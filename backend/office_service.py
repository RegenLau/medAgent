"""本地 Office 引擎（deepseek_harness.office）与工作台图片/文档附件解析服务。

职责边界：
1. 统一管理本地离线 Office 引擎（LibreOffice Kit + 独立 Node）缓存、下载与健康状态；
2. 将已生成的 Word 报告（.docx）按内容哈希缓存转换为 PDF 或逐页高清 PNG 预览图；
3. 校验、持久化并解析工作台用户上传的图片与文档附件（Word/Excel/PDF/PPT/CSV/TXT），
   为多模态模型生成受控的文本摘要与编码图像块，不暴露宿主机文件系统给大模型。
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import shutil
import tarfile
import threading
import xml.etree.ElementTree as ET
import zipfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Iterator
from uuid import uuid4

import deepseek_harness_runtime
import httpx
from deepseek_harness.office import OfficeError, OfficeOptions, convert, recalculate, render_images
from docx import Document
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import DATA_DIR, DSH_RESOURCES_DIR, OFFICE_CACHE_DIR, ROOT, UPLOADS_DIR
from .db import get_conn

MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024  # 单文件上限 15 MB
MAX_ATTACHMENTS_PER_TURN = 6
MAX_EXTRACTED_CHARS = 12_000
MAX_DOC_PREVIEW_PAGES = 4
MAX_LLM_IMAGE_EDGE = 1600
MAX_LLM_IMAGE_BYTES = 2_400_000

IMAGE_EXTENSIONS: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

DOCUMENT_EXTENSIONS: dict[str, str] = {
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pdf": "application/pdf",
    ".csv": "text/csv",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".json": "application/json",
    ".rtf": "application/rtf",
}

ALL_ALLOWED_EXTENSIONS: dict[str, str] = {**IMAGE_EXTENSIONS, **DOCUMENT_EXTENSIONS}

_OFFICE_LOCK = threading.Lock()
_SAFE_FILENAME_RE = re.compile(r"[^\w.\-\u4e00-\u9fff()（）\s]+")


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _office_cache_dir() -> Path:
    """选择本地 Office 资源缓存目录：优先显式环境变量，其次项目内 .local/dsh_resources，兼容复用全局已有缓存。"""
    explicit = (os.environ.get("DSH_RESOURCE_CACHE") or "").strip()
    if explicit:
        return Path(explicit).expanduser().resolve()

    local_cache = DSH_RESOURCES_DIR.resolve()
    project_cache = (ROOT / ".local" / "dsh_resources").resolve()
    global_cache = (Path.home() / ".cache" / "deepseek-harness" / "resources").resolve()
    # 优先当前数据目录；若未命中但仓库 .local 或本机默认目录已有完整缓存，则直接复用
    if _has_complete_office_in(local_cache):
        return local_cache
    if project_cache != local_cache and _has_complete_office_in(project_cache):
        return project_cache
    if _has_complete_office_in(global_cache):
        return global_cache
    return local_cache


def _has_complete_office_in(cache_root: Path) -> bool:
    if not cache_root.is_dir():
        return False
    prev = os.environ.get("DSH_RESOURCE_CACHE")
    try:
        os.environ["DSH_RESOURCE_CACHE"] = str(cache_root)
        deepseek_harness_runtime.resolve_office_launch_args()
        return True
    except Exception:
        return False
    finally:
        if prev is None:
            os.environ.pop("DSH_RESOURCE_CACHE", None)
        else:
            os.environ["DSH_RESOURCE_CACHE"] = prev


@contextmanager
def _with_office_cache_env() -> Iterator[Path]:
    cache_dir = _office_cache_dir()
    cache_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    prev = os.environ.get("DSH_RESOURCE_CACHE")
    os.environ["DSH_RESOURCE_CACHE"] = str(cache_dir)
    try:
        yield cache_dir
    finally:
        if prev is None:
            os.environ.pop("DSH_RESOURCE_CACHE", None)
        else:
            os.environ["DSH_RESOURCE_CACHE"] = prev


def get_office_status() -> dict[str, Any]:
    """检查本地 Office 引擎是否已完成离线组件初始化。"""
    cache_dir = _office_cache_dir()
    with _OFFICE_LOCK:
        with _with_office_cache_env():
            try:
                node_bin, cli_js = deepseek_harness_runtime.resolve_office_launch_args()
                return {
                    "ready": True,
                    "cache_dir": str(cache_dir),
                    "engine": "LibreOffice Kit (deepseek_harness.office)",
                    "capabilities": ["convert", "recalculate", "render_images"],
                    "node_path": node_bin,
                    "cli_path": cli_js,
                    "message": "本地 Office 引擎已就绪（支持 Word 转 PDF、文档渲染 PNG 预览与表格公式重算）",
                }
            except Exception as exc:
                return {
                    "ready": False,
                    "cache_dir": str(cache_dir),
                    "engine": "LibreOffice Kit (deepseek_harness.office)",
                    "capabilities": ["convert", "recalculate", "render_images"],
                    "message": f"离线组件尚未初始化（{exc}）",
                }


def _verify_sri(raw: bytes, integrity: str) -> None:
    algo, _, expected_b64 = (integrity or "").partition("-")
    if algo != "sha512" or not expected_b64:
        raise ValueError(f"不支持的完整性校验格式：{integrity}")
    actual_b64 = base64.b64encode(hashlib.sha512(raw).digest()).decode("ascii")
    if actual_b64 != expected_b64:
        raise ValueError("离线包 SHA-512 完整性校验未通过，已中止安装。")


def _safe_extract_npm_tgz(tgz_bytes: bytes, dest_dir: Path) -> None:
    dest_root = dest_dir.resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(tgz_bytes), mode="r:gz") as tf:
        for member in tf.getmembers():
            rel = member.name.lstrip("./")
            if rel.startswith("package/"):
                rel = rel[len("package/") :]
            if not rel or rel == ".":
                continue
            target = (dest_root / rel).resolve()
            if dest_root != target and dest_root not in target.parents:
                raise ValueError(f"压缩包包含非法路径：{member.name}")
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(parents=True, exist_ok=True)
                extracted = tf.extractfile(member)
                if extracted is not None:
                    target.write_bytes(extracted.read())
                    os.chmod(target, member.mode & 0o777 or 0o644)
            elif member.issym():
                target.parent.mkdir(parents=True, exist_ok=True)
                if target.exists() or target.is_symlink():
                    target.unlink()
                os.symlink(member.linkname, target)


def _install_office_via_manifest_mirror(cache_dir: Path) -> None:
    """按官方 wheel 内置 downloads.json 校验并安装离线 Office 组件（优先国内镜像，逐包校验 SHA-512）。"""
    tag = deepseek_harness_runtime._current_platform_tag()
    runtime_bin = deepseek_harness_runtime.bundled_runtime_path()
    manifest = deepseek_harness_runtime._resources.validate_downloads(runtime_bin.with_name(tag), tag)
    identity = str(manifest["identity"])
    node_exe = shutil.which("node")
    if not node_exe:
        raise RuntimeError("未检测到系统 Node.js，无法执行镜像加速安装。")

    target_root = cache_dir / identity
    target_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    office_dir = target_root / "office"
    with TemporaryDirectory(prefix=".office-stage-", dir=target_root) as tmp:
        stage = Path(tmp)
        mirror_base = (os.environ.get("DSH_NPM_MIRROR") or "https://registry.npmmirror.com").rstrip("/")
        with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(120.0, connect=15.0)) as client:
            for pkg in manifest["office"]:
                orig_url = str(pkg["url"])
                urls = [orig_url]
                if orig_url.startswith("https://registry.npmjs.org/"):
                    urls.insert(0, orig_url.replace("https://registry.npmjs.org", mirror_base, 1))
                payload: bytes | None = None
                last_err: Exception | None = None
                for url in urls:
                    try:
                        resp = client.get(url)
                        resp.raise_for_status()
                        _verify_sri(resp.content, str(pkg["integrity"]))
                        payload = resp.content
                        break
                    except Exception as exc:
                        last_err = exc
                if payload is None:
                    raise RuntimeError(f"下载组件 {pkg['name']} 失败：{last_err}")
                _safe_extract_npm_tgz(payload, stage / str(pkg["directory"]))

        node_link = stage / "node" / "bin" / ("node.exe" if tag == "win-x64" else "node")
        node_link.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(node_exe, node_link)
        (stage / "complete").write_text(identity, encoding="utf-8")

        if office_dir.exists():
            shutil.rmtree(office_dir, ignore_errors=True)
        shutil.move(str(stage), str(office_dir))


def ensure_office_downloaded() -> dict[str, Any]:
    """显式下载并校验本地 Office 离线引擎至缓存目录（超时自动回退至 SHA-512 校验镜像安装）。"""
    status = get_office_status()
    if status["ready"]:
        return status
    with _OFFICE_LOCK:
        with _with_office_cache_env() as cache_dir:
            try:
                _install_office_via_manifest_mirror(cache_dir)
            except Exception:
                deepseek_harness_runtime.download_office()
    return get_office_status()


def _default_office_options() -> OfficeOptions:
    font_dirs: list[Path] = []
    for candidate in (
        Path("/System/Library/Fonts"),
        Path("/System/Library/Fonts/Supplemental"),
        Path("/Library/Fonts"),
        Path("/usr/share/fonts"),
    ):
        if candidate.is_dir():
            font_dirs.append(candidate)
    return OfficeOptions(
        timeout_ms=90_000,
        font_directories=font_dirs or None,
    )


def _require_office_ready() -> None:
    status = get_office_status()
    if not status["ready"]:
        raise RuntimeError(
            "本地 Office 引擎尚未初始化。请在「运营后台 → 技能与模型 → 模型与沙箱配置」点击「初始化本地 Office 引擎」后重试。"
        )


def convert_docx_to_pdf(docx_path: Path) -> Path:
    """将指定 .docx 文件转换为 .pdf，按原文件 SHA-256 缓存复用。"""
    if not docx_path.is_file():
        raise FileNotFoundError(f"找不到源文件：{docx_path.name}")
    _require_office_ready()

    digest = _sha256_file(docx_path)
    pdf_dir = OFFICE_CACHE_DIR / "pdf"
    pdf_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    target_pdf = pdf_dir / f"{digest}.pdf"
    if target_pdf.is_file() and target_pdf.stat().st_size > 0:
        return target_pdf

    with _OFFICE_LOCK:
        if target_pdf.is_file() and target_pdf.stat().st_size > 0:
            return target_pdf
        with TemporaryDirectory(prefix="office-pdf-", dir=pdf_dir) as tmp:
            stage_pdf = Path(tmp) / f"{digest}.pdf"
            with _with_office_cache_env():
                try:
                    convert(docx_path, stage_pdf, options=_default_office_options())
                except OfficeError as exc:
                    raise RuntimeError(f"Word 转 PDF 失败：{exc}") from exc
            stage_pdf.replace(target_pdf)
    return target_pdf


def render_document_preview_images(
    input_path: Path,
    *,
    max_pages: int = 12,
    dpi: int = 130,
) -> dict[str, Any]:
    """将 Word/PDF/PPT/Excel 渲染为高清 PNG 页面图并按内容哈希缓存。"""
    if not input_path.is_file():
        raise FileNotFoundError(f"找不到源文件：{input_path.name}")
    _require_office_ready()

    digest = _sha256_file(input_path)
    preview_root = OFFICE_CACHE_DIR / "preview"
    preview_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    target_dir = preview_root / f"{digest}-p{max_pages}-d{dpi}"
    meta_file = target_dir / "preview_meta.json"

    if meta_file.is_file():
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        if all((target_dir / item["filename"]).is_file() for item in meta.get("pages", [])):
            return {**meta, "dir": target_dir}

    with _OFFICE_LOCK:
        if meta_file.is_file():
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            if all((target_dir / item["filename"]).is_file() for item in meta.get("pages", [])):
                return {**meta, "dir": target_dir}
        with TemporaryDirectory(prefix="office-render-", dir=preview_root) as tmp:
            opts = _default_office_options()
            out_dir = Path(tmp) / "pages"
            with _with_office_cache_env():
                try:
                    rendered = render_images(
                        input_path,
                        out_dir,
                        pages="all",
                        dpi=dpi,
                        max_pages=max_pages,
                        options=opts,
                    )
                except OfficeError as exc:
                    if "exceeds maxpages" in str(exc).lower() and max_pages > 0:
                        try:
                            rendered = render_images(
                                input_path,
                                Path(tmp) / "pages-capped",
                                pages=list(range(1, max_pages + 1)),
                                dpi=dpi,
                                max_pages=max_pages,
                                options=opts,
                            )
                        except OfficeError as retry_exc:
                            raise RuntimeError(f"文档页面渲染失败：{retry_exc}") from retry_exc
                    else:
                        raise RuntimeError(f"文档页面渲染失败：{exc}") from exc

            if target_dir.exists():
                shutil.rmtree(target_dir, ignore_errors=True)
            target_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

            pages: list[dict[str, Any]] = []
            for idx, img in enumerate(rendered.images, start=1):
                page_no = img.page if img.page is not None else idx
                fname = f"page-{idx:02d}.png"
                shutil.copy2(img.path, target_dir / fname)
                pages.append(
                    {
                        "index": idx,
                        "page": page_no,
                        "filename": fname,
                        "width": img.width,
                        "height": img.height,
                        "sheet": img.sheet,
                    }
                )
            meta = {
                "sha256": digest,
                "page_count": rendered.page_count,
                "rendered_count": len(pages),
                "dpi": rendered.dpi,
                "backend": rendered.backend,
                "raster_engine": rendered.raster_engine,
                "missing_fonts": list(rendered.missing_fonts),
                "pages": pages,
            }
            meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return {**meta, "dir": target_dir}


def recalculate_spreadsheet(input_path: Path, output_path: Path) -> Path:
    """调用本地 Office 引擎刷新表格公式缓存。"""
    _require_office_ready()
    with _OFFICE_LOCK:
        with _with_office_cache_env():
            recalculate(input_path, output_path, options=_default_office_options())
    return output_path


# ---------------- 附件解析与多模态内容构建 ----------------


def _sanitize_filename(name: str) -> str:
    base = Path(name or "attachment").name.strip()
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._ ")
    if not cleaned:
        cleaned = "attachment"
    return cleaned[:120]


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _truncate_text(text: str, limit: int = MAX_EXTRACTED_CHARS) -> str:
    cleaned = re.sub(r"\r\n?", "\n", text).strip()
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[:limit] + f"\n\n...（附件正文共 {len(cleaned)} 字，已截断至前 {limit} 字）"


def _extract_docx_text(path: Path) -> str:
    doc = Document(str(path))
    parts: list[str] = []
    for p in doc.paragraphs:
        t = p.text.strip()
        if t:
            parts.append(t)
    for ti, table in enumerate(doc.tables[:12], start=1):
        rows_md: list[str] = []
        for row in table.rows[:60]:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                rows_md.append("| " + " | ".join(cells) + " |")
        if rows_md:
            parts.append(f"\n[表格 {ti}]\n" + "\n".join(rows_md))
    return _truncate_text("\n".join(parts))


def _col_ref_to_index(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _extract_xlsx_text(path: Path) -> str:
    """零新增依赖解析 .xlsx 工作表单元格与汇总文本。"""
    ns_main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    ns_rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    parts: list[str] = []

    with zipfile.ZipFile(path, "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall(f"{{{ns_main}}}si"):
                texts = [t.text or "" for t in si.iter(f"{{{ns_main}}}t")]
                shared_strings.append("".join(texts))

        rels: dict[str, str] = {}
        if "xl/_rels/workbook.xml.rels" in zf.namelist():
            rel_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
            for rel in rel_root:
                rid = rel.attrib.get("Id")
                target = rel.attrib.get("Target")
                if rid and target:
                    target = target.lstrip("/")
                    rels[rid] = target if target.startswith("xl/") else f"xl/{target}"

        sheets: list[tuple[str, str]] = []
        if "xl/workbook.xml" in zf.namelist():
            wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
            for sh in wb_root.findall(f".//{{{ns_main}}}sheet"):
                name = sh.attrib.get("name", "Sheet")
                rid = sh.attrib.get(f"{{{ns_rel}}}id", "")
                target = rels.get(rid)
                if target and target in zf.namelist():
                    sheets.append((name, target))
        if not sheets:
            for name in sorted(zf.namelist()):
                if name.startswith("xl/worksheets/sheet") and name.endswith(".xml"):
                    sheets.append((Path(name).stem, name))

        for sheet_name, xml_path in sheets[:8]:
            sh_root = ET.fromstring(zf.read(xml_path))
            rows_out: list[str] = []
            for row in sh_root.findall(f".//{{{ns_main}}}sheetData/{{{ns_main}}}row")[:120]:
                cells_map: dict[int, str] = {}
                max_col = -1
                for cell in row.findall(f"{{{ns_main}}}c"):
                    ref = cell.attrib.get("r", "")
                    col_idx = _col_ref_to_index(ref) if ref else max_col + 1
                    ctype = cell.attrib.get("t", "")
                    val = ""
                    if ctype == "s":
                        v_el = cell.find(f"{{{ns_main}}}v")
                        if v_el is not None and v_el.text is not None:
                            try:
                                val = shared_strings[int(v_el.text)]
                            except (ValueError, IndexError):
                                val = v_el.text
                    elif ctype == "inlineStr":
                        val = "".join(t.text or "" for t in cell.iter(f"{{{ns_main}}}t"))
                    else:
                        v_el = cell.find(f"{{{ns_main}}}v")
                        if v_el is not None and v_el.text is not None:
                            val = v_el.text
                    val = val.strip().replace("\n", " ")
                    if val:
                        cells_map[col_idx] = val
                        max_col = max(max_col, col_idx)
                if max_col >= 0:
                    line = [cells_map.get(i, "") for i in range(min(max_col + 1, 24))]
                    rows_out.append("| " + " | ".join(line) + " |")
            if rows_out:
                parts.append(f"## 工作表：{sheet_name}\n" + "\n".join(rows_out))
    return _truncate_text("\n\n".join(parts))


def _extract_pptx_text(path: Path) -> str:
    ns_a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    parts: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        slides = sorted(
            (n for n in zf.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
            key=lambda s: int(re.search(r"(\d+)", s).group(1)),  # type: ignore[union-attr]
        )
        for idx, slide_xml in enumerate(slides[:30], start=1):
            root = ET.fromstring(zf.read(slide_xml))
            texts = [t.text.strip() for t in root.iter(f"{{{ns_a}}}t") if t.text and t.text.strip()]
            if texts:
                parts.append(f"### 第 {idx} 页\n" + "\n".join(texts))
    return _truncate_text("\n\n".join(parts))


def _encode_image_for_llm(path: Path, mime_type: str) -> tuple[str, str]:
    """将图片压缩至适合大模型视觉输入的尺寸与体积，返回 (base64, mimeType)。"""
    raw = path.read_bytes()
    if len(raw) <= MAX_LLM_IMAGE_BYTES and mime_type in ("image/png", "image/jpeg", "image/webp"):
        try:
            with Image.open(io.BytesIO(raw)) as img:
                if max(img.size) <= MAX_LLM_IMAGE_EDGE:
                    return base64.b64encode(raw).decode("ascii"), mime_type
        except Exception:
            pass

    with Image.open(path) as img:
        img = ImageOps.exif_transpose(img)
        img.thumbnail((MAX_LLM_IMAGE_EDGE, MAX_LLM_IMAGE_EDGE), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        if img.mode in ("RGBA", "LA", "P"):
            img.convert("RGBA").save(buf, format="PNG", optimize=True)
            out_mime = "image/png"
        else:
            img.convert("RGB").save(buf, format="JPEG", quality=86, optimize=True)
            out_mime = "image/jpeg"
        return base64.b64encode(buf.getvalue()).decode("ascii"), out_mime


def save_and_process_attachment(
    *,
    scope: str,
    filename: str,
    content_type: str,
    raw_bytes: bytes,
) -> dict[str, Any]:
    """校验、落盘并解析用户上传的图片或文档附件，返回元数据记录。"""
    if not raw_bytes:
        raise ValueError("上传文件不能为空。")
    if len(raw_bytes) > MAX_ATTACHMENT_BYTES:
        raise ValueError(f"单个文件大小不能超过 {MAX_ATTACHMENT_BYTES // (1024 * 1024)} MB。")

    safe_name = _sanitize_filename(filename)
    ext = Path(safe_name).suffix.lower()
    if ext not in ALL_ALLOWED_EXTENSIONS:
        supported = "PNG/JPG/WEBP/GIF 图片，以及 DOCX/DOC/XLSX/XLS/ODS/PPTX/PPT/PDF/CSV/TXT/MD/JSON"
        raise ValueError(f"暂不支持 {ext or '未知'} 格式，当前支持：{supported}。")

    is_image = ext in IMAGE_EXTENSIONS
    mime_type = ALL_ALLOWED_EXTENSIONS[ext]
    if is_image:
        try:
            with Image.open(io.BytesIO(raw_bytes)) as img:
                img.verify()
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise ValueError("图片文件损坏或格式无效，请重新选择图片。") from exc

    att_id = f"att-{uuid4().hex[:14]}"
    att_dir = UPLOADS_DIR / att_id
    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    att_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    storage_path = att_dir / f"source{ext}"
    storage_path.write_bytes(raw_bytes)

    extracted_text = ""
    preview_images: list[dict[str, Any]] = []
    office_note = ""

    if not is_image:
        office_ready = get_office_status()["ready"]
        try:
            if ext in (".txt", ".md", ".csv", ".json"):
                extracted_text = _truncate_text(_decode_text_bytes(raw_bytes))
            elif ext == ".docx":
                extracted_text = _extract_docx_text(storage_path)
                if office_ready:
                    try:
                        rendered = render_document_preview_images(storage_path, max_pages=MAX_DOC_PREVIEW_PAGES, dpi=115)
                        preview_images = [
                            {"page": p["page"], "path": str(rendered["dir"] / p["filename"]), "width": p["width"], "height": p["height"]}
                            for p in rendered["pages"]
                        ]
                        office_note = f"已由本地 Office 引擎渲染 {len(preview_images)}/{rendered['page_count']} 页预览"
                    except Exception:
                        pass
            elif ext == ".xlsx":
                target_xlsx = storage_path
                if office_ready:
                    try:
                        recalc_path = att_dir / "recalculated.xlsx"
                        recalculate_spreadsheet(storage_path, recalc_path)
                        target_xlsx = recalc_path
                        office_note = "已由本地 Office 引擎重算公式缓存"
                    except Exception:
                        office_note = "已直接解析工作表内容"
                extracted_text = _extract_xlsx_text(target_xlsx)
            elif ext in (".xls", ".ods"):
                if not office_ready:
                    raise ValueError(f"解析 {ext} 表格需要先初始化本地 Office 引擎，或另存为 .xlsx 后上传。")
                converted_xlsx = att_dir / "converted.xlsx"
                recalculate_spreadsheet(storage_path, converted_xlsx)
                extracted_text = _extract_xlsx_text(converted_xlsx)
                office_note = "已由本地 Office 引擎转换并重算公式"
            elif ext in (".doc", ".rtf"):
                if not office_ready:
                    raise ValueError(f"解析 {ext} 文档需要先初始化本地 Office 引擎，或另存为 .docx 后上传。")
                converted_docx = att_dir / "converted.docx"
                with _OFFICE_LOCK:
                    with _with_office_cache_env():
                        convert(storage_path, converted_docx, options=_default_office_options())
                extracted_text = _extract_docx_text(converted_docx)
                office_note = "已由本地 Office 引擎转换为 DOCX 并提取正文"
            elif ext == ".pptx":
                extracted_text = _extract_pptx_text(storage_path)
                if office_ready:
                    try:
                        rendered = render_document_preview_images(storage_path, max_pages=MAX_DOC_PREVIEW_PAGES, dpi=115)
                        preview_images = [
                            {"page": p["page"], "path": str(rendered["dir"] / p["filename"]), "width": p["width"], "height": p["height"]}
                            for p in rendered["pages"]
                        ]
                        office_note = f"已提取文本并渲染 {len(preview_images)}/{rendered['page_count']} 页画面"
                    except Exception:
                        pass
            elif ext in (".pdf", ".ppt"):
                if office_ready:
                    rendered = render_document_preview_images(storage_path, max_pages=MAX_DOC_PREVIEW_PAGES, dpi=125)
                    preview_images = [
                        {"page": p["page"], "path": str(rendered["dir"] / p["filename"]), "width": p["width"], "height": p["height"]}
                        for p in rendered["pages"]
                    ]
                    office_note = f"已由本地 Office 引擎渲染前 {len(preview_images)}/{rendered['page_count']} 页供视觉识读"
                else:
                    raise ValueError(f"读取 {ext.upper()} 附件页面需要先初始化本地 Office 引擎（可在运营后台一键初始化）。")
        except ValueError:
            shutil.rmtree(att_dir, ignore_errors=True)
            raise
        except Exception as exc:
            shutil.rmtree(att_dir, ignore_errors=True)
            raise ValueError(f"附件「{safe_name}」解析失败：{exc}") from exc

    now = _now_iso()
    kind = "image" if is_image else "document"
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO agent_attachments(
                id, scope, kind, filename, mime_type, size_bytes, storage_path,
                extracted_text, preview_images_json, office_note, created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                att_id,
                scope,
                kind,
                safe_name,
                mime_type,
                len(raw_bytes),
                str(storage_path),
                extracted_text,
                json.dumps(preview_images, ensure_ascii=False),
                office_note,
                now,
            ),
        )

    return format_attachment_public(
        {
            "id": att_id,
            "scope": scope,
            "kind": kind,
            "filename": safe_name,
            "mime_type": mime_type,
            "size_bytes": len(raw_bytes),
            "extracted_text": extracted_text,
            "preview_images": preview_images,
            "office_note": office_note,
            "created_at": now,
        }
    )


def format_attachment_public(record: dict[str, Any]) -> dict[str, Any]:
    """返回前端展示用的脱敏附件元数据（不暴露宿主机磁盘绝对路径）。"""
    att_id = record["id"]
    scope = record["scope"]
    preview_images = record.get("preview_images") or []
    return {
        "id": att_id,
        "kind": record["kind"],
        "filename": record["filename"],
        "mime_type": record["mime_type"],
        "size_bytes": int(record["size_bytes"]),
        "url": f"/api/agent/attachments/{att_id}?scope={scope}",
        "preview_pages": [
            {
                "page": p["page"],
                "width": p.get("width", 0),
                "height": p.get("height", 0),
                "url": f"/api/agent/attachments/{att_id}/preview/{p['page']}?scope={scope}",
            }
            for p in preview_images
        ],
        "extracted_chars": len(record.get("extracted_text") or ""),
        "office_note": record.get("office_note") or "",
        "created_at": record.get("created_at") or "",
    }


def get_attachment_record(att_id: str, scope: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM agent_attachments WHERE id = ? AND scope = ?",
            (att_id, scope),
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    d["preview_images"] = json.loads(d.pop("preview_images_json") or "[]")
    return d


def resolve_attachments_for_turn(attachment_ids: list[str], scope: str) -> list[dict[str, Any]]:
    """按权限范围加载本轮对话附件，包含多模态 LLM 所需的 base64 图像块与提取正文。"""
    clean_ids: list[str] = []
    for raw in attachment_ids:
        aid = (raw or "").strip()
        if aid and aid not in clean_ids:
            clean_ids.append(aid)
    if len(clean_ids) > MAX_ATTACHMENTS_PER_TURN:
        raise ValueError(f"单次提问最多附带 {MAX_ATTACHMENTS_PER_TURN} 个图片或附件。")

    resolved: list[dict[str, Any]] = []
    for aid in clean_ids:
        rec = get_attachment_record(aid, scope)
        if not rec:
            raise ValueError(f"找不到当前范围的附件（{aid}），请重新上传。")
        path = Path(rec["storage_path"])
        if not path.is_file():
            raise ValueError(f"附件「{rec['filename']}」已失效，请重新上传。")

        image_blocks: list[dict[str, str]] = []
        if rec["kind"] == "image":
            b64, mime = _encode_image_for_llm(path, rec["mime_type"])
            image_blocks.append({"type": "image", "data": b64, "mimeType": mime})
        elif rec.get("preview_images") and not rec.get("extracted_text"):
            # PDF/PPT 等无纯文本的附件：把 Office 引擎渲染的页面图传给模型视觉识读
            for page_item in rec["preview_images"][:MAX_DOC_PREVIEW_PAGES]:
                p_path = Path(page_item["path"])
                if p_path.is_file():
                    b64, mime = _encode_image_for_llm(p_path, "image/png")
                    image_blocks.append({"type": "image", "data": b64, "mimeType": mime})

        resolved.append(
            {
                **rec,
                "public": format_attachment_public(rec),
                "image_blocks": image_blocks,
            }
        )
    return resolved


def clear_uploads_and_sessions_storage() -> None:
    """演示复位时清理用户上传附件与持久化会话目录，但保留本地 Office 引擎离线缓存。"""
    from .config import DSH_SESSIONS_DIR

    for target in (UPLOADS_DIR, DSH_SESSIONS_DIR):
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
