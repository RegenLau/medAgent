"""省级审方规则库文件批量导入服务（支持 Excel .xlsx / Word .docx / CSV 自动解析与增量比对）。"""

from __future__ import annotations

import csv
import io
import re
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from docx import Document

from .db import get_conn
from .hubei_audit_rules_batch1 import (
    OFFICIAL_POPUP_TYPES,
    OFFICIAL_RULE_TYPES,
    popup_action_advice,
    popup_to_severity,
)
from .ops_service import record_audit_log

# 演示用“湖北省第二批自定义审方规则”样例（用于无本地文件时直接演练 AI 解析与增量比对：含新增与更新）
BATCH2_DEMO_ROWS: list[dict[str, str]] = [
    {
        "rule_code": "HB2-01-01",
        "drug_generic_name": "磷酸奥司他韦",
        "rule_name": "磷酸奥司他韦颗粒 · 流感抗病毒疗程与年龄核查",
        "category": "疗程",
        "popup_type": "警示",
        "target_drug_keyword": "奥司他韦",
        "target_diag_keyword": "流感",
        "target_age_group": "儿童",
        "condition_desc": "用于甲型和乙型流感治疗时，常规疗程为 5 日；单次处方疗程超过 7 日或用于 1 岁以下婴幼儿须提示复核。",
        "action_advice": "弹窗警示并提示医师核对患儿月龄、体重给药方案及 5 日标准疗程。",
        "reference_basis": "说明书；《流行性感冒诊疗方案（2025年版）》",
    },
    {
        "rule_code": "HB2-02-01",
        "drug_generic_name": "布洛芬",
        "rule_name": "布洛芬混悬液 · 儿科退热重复用药与体重剂量拦截",
        "category": "药品用量",
        "popup_type": "拦截/警示",
        "target_drug_keyword": "布洛芬",
        "target_diag_keyword": "发热",
        "target_age_group": "儿童",
        "condition_desc": "儿童退热每次按体重 5–10 mg/kg，24 小时不超过 4 次；禁止与复方感冒药中同类解热镇痛成分重复开具。",
        "action_advice": "高危重复用药拦截，需医师核对患儿体重及联用复方制剂后修改。",
        "reference_basis": "说明书；《湖北省第二批自定义审方规则草案》",
    },
    {
        "rule_code": "HB2-03-01",
        "drug_generic_name": "阿奇霉素",
        "rule_name": "阿奇霉素干混悬剂 · 门急诊大环内酯类超疗程管控",
        "category": "疗程",
        "popup_type": "警示",
        "target_drug_keyword": "阿奇霉素",
        "target_diag_keyword": "",
        "target_age_group": "儿童",
        "condition_desc": "常规支原体感染口服 3–5 日方案，连续开具超过 7 日须提示评估肝功能与 QT 间期风险。",
        "action_advice": "提示临床药师复核用药疗程，避免无指征延长给药。",
        "reference_basis": "说明书；《儿童肺炎支原体肺炎诊疗指南》",
    },
    {
        "rule_code": "HB1-01-03",
        "drug_generic_name": "依达拉奉",
        "rule_name": "依达拉奉 · 适应症（第二批修订同步）",
        "category": "适应症",
        "popup_type": "拦截/警示",
        "target_drug_keyword": "依达拉奉",
        "target_diag_keyword": "",
        "target_age_group": "",
        "condition_desc": "用于改善急性脑梗死所致的神经症状、日常生活活动能力和功能障碍；非脑梗死急性期及无明确影像诊断依据禁止超适应症使用（第二批修订细化口径）。",
        "action_advice": "须由临床医师补充脑梗死诊断依据或修改处方后方可通过。",
        "reference_basis": "说明书；《湖北省医疗机构自定义审方规则库（第一批/第二批修订）》",
    },
    {
        "rule_code": "HB2-04-01",
        "drug_generic_name": "二甲双胍",
        "rule_name": "二甲双胍缓释片 · 缓控释剂型不可掰服强制校验",
        "category": "给药途径",
        "popup_type": "拦截",
        "target_drug_keyword": "二甲双胍缓释",
        "target_diag_keyword": "",
        "target_age_group": "老年",
        "condition_desc": "缓释制剂须整片吞服，处方用法出现「半片」「掰开」「研碎」字样时触发黑灯拦截。",
        "action_advice": "系统拦截并建议改为普通片小规格（0.25g）或调整为整片给药。",
        "reference_basis": "说明书；《医疗机构处方审核规范》",
    },
]

_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "rule_code": ("规则编号", "编号", "rule_code", "代码"),
    "drug_generic_name": ("药品通用名称", "药品通用名", "通用名", "药品名称", "药名", "drug_generic_name"),
    "rule_name": ("规则名称", "规则标题", "rule_name"),
    "category": ("规则类型", "问题分类", "分类", "类别", "category"),
    "popup_type": ("弹框类型", "拦截级别", "弹框", "警示级别", "popup_type"),
    "target_drug_keyword": ("目标药品关键词", "药品关键词", "匹配药品", "target_drug_keyword"),
    "target_diag_keyword": ("目标诊断关键词", "诊断关键词", "诊断", "target_diag_keyword"),
    "target_age_group": ("人群", "目标人群", "年龄组", "target_age_group"),
    "condition_desc": ("规则提示内容", "规则内容", "触发条件", "审核口径", "说明", "condition_desc"),
    "action_advice": ("处置建议", "审方建议", "建议", "action_advice"),
    "reference_basis": ("参考依据", "依据", "说明书依据", "reference_basis"),
}


def _match_header_key(raw_header: str) -> str:
    clean = re.sub(r"\s+", "", str(raw_header or "")).lower()
    if not clean:
        return ""
    for field, aliases in _HEADER_ALIASES.items():
        for alias in aliases:
            if alias.lower() in clean or clean == alias.lower():
                return field
    return ""


def _parse_xlsx_rows(raw_bytes: bytes) -> list[dict[str, str]]:
    """纯标准库解析标准 .xlsx 首个工作表，避免额外第三方依赖。"""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
            for si in root.findall("s:si", ns):
                parts = [t.text or "" for t in si.findall(".//s:t", ns)]
                shared_strings.append("".join(parts))

        sheet_names = sorted(
            n for n in zf.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)
        )
        if not sheet_names:
            raise ValueError("Excel 文件中未找到有效工作表。")
        sheet_root = ET.fromstring(zf.read(sheet_names[0]))
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        matrix: list[list[str]] = []
        for row_el in sheet_root.findall(".//s:sheetData/s:row", ns):
            row_vals: dict[int, str] = {}
            for cell in row_el.findall("s:c", ns):
                ref = cell.attrib.get("r", "")
                col_letters = "".join(ch for ch in ref if ch.isalpha())
                col_idx = 0
                for ch in col_letters:
                    col_idx = col_idx * 26 + (ord(ch.upper()) - ord("A") + 1)
                col_idx = max(0, col_idx - 1) if col_idx else len(row_vals)
                ctype = cell.attrib.get("t", "")
                val = ""
                if ctype == "s":
                    v_el = cell.find("s:v", ns)
                    if v_el is not None and v_el.text and v_el.text.isdigit():
                        idx = int(v_el.text)
                        val = shared_strings[idx] if 0 <= idx < len(shared_strings) else ""
                elif ctype == "inlineStr":
                    val = "".join(t.text or "" for t in cell.findall(".//s:t", ns))
                else:
                    v_el = cell.find("s:v", ns)
                    val = (v_el.text or "") if v_el is not None else ""
                row_vals[col_idx] = val.strip()
            if row_vals:
                max_c = max(row_vals.keys())
                matrix.append([row_vals.get(i, "") for i in range(max_c + 1)])
    return _matrix_to_records(matrix)


def _parse_docx_rows(raw_bytes: bytes) -> list[dict[str, str]]:
    doc = Document(io.BytesIO(raw_bytes))
    records: list[dict[str, str]] = []
    for tbl in doc.tables:
        matrix = [[cell.text.strip().replace("\n", " ") for cell in row.cells] for row in tbl.rows]
        records.extend(_matrix_to_records(matrix))
    return records


def _parse_csv_rows(raw_bytes: bytes) -> list[dict[str, str]]:
    for enc in ("utf-8-sig", "gb18030", "utf-8"):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ValueError("CSV 文件编码无法识别，请使用 UTF-8 或 GBK 保存。")
    reader = csv.reader(io.StringIO(text))
    matrix = [[c.strip() for c in row] for row in reader if any(c.strip() for c in row)]
    return _matrix_to_records(matrix)


def _matrix_to_records(matrix: list[list[str]]) -> list[dict[str, str]]:
    if not matrix:
        return []
    header_idx = -1
    col_map: dict[int, str] = {}
    for idx, row in enumerate(matrix[:8]):
        mapped = {i: _match_header_key(cell) for i, cell in enumerate(row)}
        matched_keys = {k for k in mapped.values() if k}
        if len(matched_keys) >= 2 and (
            "drug_generic_name" in matched_keys
            or "rule_name" in matched_keys
            or "condition_desc" in matched_keys
        ):
            header_idx = idx
            col_map = {i: k for i, k in mapped.items() if k}
            break
    if header_idx < 0:
        return []
    out: list[dict[str, str]] = []
    last_drug = ""
    for row in matrix[header_idx + 1 :]:
        if not any(str(c or "").strip() for c in row):
            continue
        item: dict[str, str] = {}
        for i, key in col_map.items():
            if i < len(row):
                item[key] = str(row[i] or "").strip()
        if item.get("drug_generic_name"):
            last_drug = item["drug_generic_name"]
        elif last_drug:
            item["drug_generic_name"] = last_drug
        if not item.get("condition_desc") and not item.get("rule_name"):
            continue
        out.append(item)
    return out


def parse_rules_upload(filename: str, raw_bytes: bytes) -> list[dict[str, str]]:
    ext = Path(filename or "").suffix.lower()
    if ext == ".csv":
        rows = _parse_csv_rows(raw_bytes)
    elif ext == ".xlsx":
        rows = _parse_xlsx_rows(raw_bytes)
    elif ext == ".docx":
        rows = _parse_docx_rows(raw_bytes)
    else:
        raise ValueError("仅支持导入 .xlsx（Excel）、.docx（Word 规则表）或 .csv 文件。")
    if not rows:
        raise ValueError("未在文件中识别出有效审方规则行，请检查表头是否包含「药品通用名称」「规则类型」「规则提示内容」等列。")
    return rows


def build_sample_csv_bytes() -> bytes:
    buf = io.StringIO()
    cols = [
        "规则编号",
        "药品通用名称",
        "规则名称",
        "规则类型",
        "弹框类型",
        "目标药品关键词",
        "目标诊断关键词",
        "人群",
        "规则提示内容",
        "处置建议",
        "参考依据",
    ]
    writer = csv.writer(buf)
    writer.writerow(cols)
    for r in BATCH2_DEMO_ROWS:
        writer.writerow(
            [
                r["rule_code"],
                r["drug_generic_name"],
                r["rule_name"],
                r["category"],
                r["popup_type"],
                r["target_drug_keyword"],
                r["target_diag_keyword"],
                r["target_age_group"],
                r["condition_desc"],
                r["action_advice"],
                r["reference_basis"],
            ]
        )
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def _normalize_candidate(raw: dict[str, Any], seq: int) -> tuple[dict[str, Any], str]:
    drug = str(raw.get("drug_generic_name") or raw.get("target_drug_keyword") or "").strip()[:60]
    cat = str(raw.get("category") or "适应症").strip()[:24]
    if cat not in OFFICIAL_RULE_TYPES and cat not in ("适应症", "用法用量", "重复用药", "相互作用", "儿科安全", "老年安全", "医保码规范"):
        cat = "适应症"
    popup = str(raw.get("popup_type") or "警示").strip()
    if popup not in OFFICIAL_POPUP_TYPES:
        popup = "拦截" if "拦截" in popup and "警示" not in popup else ("拦截/警示" if "拦截" in popup else "警示")
    cond = str(raw.get("condition_desc") or "").strip()[:2000]
    rule_name = str(raw.get("rule_name") or "").strip()[:120]
    if not rule_name:
        rule_name = f"{drug} · {cat}" if drug else f"导入审方规则 {seq}"
    if not cond:
        return {}, "缺少「规则提示内容/触发条件」"
    code = str(raw.get("rule_code") or "").strip()[:32]
    target_drug = str(raw.get("target_drug_keyword") or drug).strip()[:60]
    target_diag = str(raw.get("target_diag_keyword") or "").strip()[:60]
    age_grp = str(raw.get("target_age_group") or "").strip()
    if age_grp not in ("", "儿童", "成人", "老年"):
        age_grp = ""
    advice = str(raw.get("action_advice") or "").strip()[:400] or popup_action_advice(popup)
    basis = str(raw.get("reference_basis") or "说明书；省级文件导入").strip()[:240]
    return (
        {
            "rule_code": code,
            "drug_generic_name": drug,
            "rule_name": rule_name,
            "category": cat,
            "popup_type": popup,
            "severity": popup_to_severity(popup),
            "target_drug_keyword": target_drug,
            "target_diag_keyword": target_diag,
            "target_age_group": age_grp,
            "condition_desc": cond,
            "action_advice": advice,
            "reference_basis": basis,
        },
        "",
    )


def preview_audit_rules_import(raw_rows: list[dict[str, Any]], *, source_name: str = "上传规则文件") -> dict[str, Any]:
    """将解析结果与现有省级审方规则库比对，输出新增 / 更新 / 无变化明细。"""
    with get_conn() as conn:
        existing_rows = [dict(r) for r in conn.execute("SELECT * FROM provincial_audit_rules").fetchall()]
    by_code = {str(r["rule_code"]).strip().upper(): r for r in existing_rows}
    by_sig = {
        (str(r.get("drug_generic_name") or "").strip(), str(r.get("rule_name") or "").strip()): r
        for r in existing_rows
    }

    items: list[dict[str, Any]] = []
    counts = {"new": 0, "update": 0, "unchanged": 0, "error": 0}
    for idx, raw in enumerate(raw_rows, start=1):
        cand, err = _normalize_candidate(raw, idx)
        if err:
            counts["error"] += 1
            items.append({"row_no": idx, "action": "error", "error": err, "diff_fields": [], "rule": raw})
            continue

        matched = None
        if cand["rule_code"]:
            matched = by_code.get(cand["rule_code"].upper())
        if matched is None:
            matched = by_sig.get((cand["drug_generic_name"], cand["rule_name"]))

        if matched is None:
            if not cand["rule_code"]:
                cand["rule_code"] = f"HB-IMP-{idx:03d}"
            counts["new"] += 1
            items.append(
                {
                    "row_no": idx,
                    "action": "new",
                    "existing_id": "",
                    "diff_fields": ["新增规则"],
                    "rule": cand,
                }
            )
            continue

        compare_map = {
            "rule_name": "规则名称",
            "category": "规则类型",
            "popup_type": "弹框类型",
            "condition_desc": "规则提示内容",
            "action_advice": "处置建议",
            "reference_basis": "参考依据",
            "target_diag_keyword": "目标诊断",
            "target_age_group": "目标人群",
        }
        diffs = [
            label
            for field, label in compare_map.items()
            if str(cand.get(field) or "").strip() != str(matched.get(field) or "").strip()
        ]
        cand["rule_code"] = matched["rule_code"]
        if diffs:
            counts["update"] += 1
            items.append(
                {
                    "row_no": idx,
                    "action": "update",
                    "existing_id": matched["id"],
                    "diff_fields": diffs,
                    "rule": cand,
                }
            )
        else:
            counts["unchanged"] += 1
            items.append(
                {
                    "row_no": idx,
                    "action": "unchanged",
                    "existing_id": matched["id"],
                    "diff_fields": [],
                    "rule": cand,
                }
            )

    return {
        "source_name": source_name,
        "total_rows": len(raw_rows),
        "new_count": counts["new"],
        "update_count": counts["update"],
        "unchanged_count": counts["unchanged"],
        "error_count": counts["error"],
        "items": items,
    }


def commit_audit_rules_import(
    raw_rows: list[dict[str, Any]],
    *,
    source_name: str = "文件批量导入",
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    preview = preview_audit_rules_import(raw_rows, source_name=source_name)
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    actor_name = (actor_ctx or {}).get("display_name") or "省卫健委药政处"
    inserted = 0
    updated = 0
    skipped = 0

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for entry in preview["items"]:
            action = entry["action"]
            rule = entry["rule"]
            if action == "new":
                code = str(rule.get("rule_code") or "").strip()
                if not code or conn.execute("SELECT 1 FROM provincial_audit_rules WHERE rule_code=?", (code,)).fetchone():
                    code = f"HB-IMP-{uuid4().hex[:6].upper()}"
                rid = f"RULE-IMP-{uuid4().hex[:8].upper()}"
                conn.execute(
                    """
                    INSERT INTO provincial_audit_rules(
                        id, rule_code, rule_name, category, severity, popup_type, rule_source,
                        rule_batch, drug_seq, drug_generic_name,
                        target_drug_keyword, target_diag_keyword, target_age_group,
                        condition_desc, action_advice, reference_basis,
                        enabled, is_builtin, updated_at, updated_by
                    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,?,?)
                    """,
                    (
                        rid,
                        code,
                        rule["rule_name"],
                        rule["category"],
                        rule["severity"],
                        rule["popup_type"],
                        f"湖北省审方规则文件导入（{source_name[:40]}）",
                        "custom",
                        0,
                        rule["drug_generic_name"],
                        rule["target_drug_keyword"],
                        rule["target_diag_keyword"],
                        rule["target_age_group"],
                        rule["condition_desc"],
                        rule["action_advice"],
                        rule["reference_basis"],
                        now_str,
                        actor_name,
                    ),
                )
                inserted += 1
            elif action == "update" and entry.get("existing_id"):
                conn.execute(
                    """
                    UPDATE provincial_audit_rules
                    SET rule_name=?, category=?, severity=?, popup_type=?,
                        target_drug_keyword=?, target_diag_keyword=?, target_age_group=?,
                        condition_desc=?, action_advice=?, reference_basis=?,
                        updated_at=?, updated_by=?
                    WHERE id=?
                    """,
                    (
                        rule["rule_name"],
                        rule["category"],
                        rule["severity"],
                        rule["popup_type"],
                        rule["target_drug_keyword"],
                        rule["target_diag_keyword"],
                        rule["target_age_group"],
                        rule["condition_desc"],
                        rule["action_advice"],
                        rule["reference_basis"],
                        now_str,
                        actor_name,
                        entry["existing_id"],
                    ),
                )
                updated += 1
            else:
                skipped += 1

    if actor_ctx:
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action="批量导入审方规则文件",
            target=source_name,
            result="success",
            detail={"inserted": inserted, "updated": updated, "skipped": skipped},
        )
    return {
        "source_name": source_name,
        "inserted_count": inserted,
        "updated_count": updated,
        "skipped_count": skipped,
    }
