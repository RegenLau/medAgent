"""统一的「药事智能体 DSH」核心运行器（DeepSeek Harness SDK + 只读沙箱 + 数字白名单核验）。

所有定期月报编制与领导专题问数/缺药替代核查/智能备药与余缺调剂，
全部统一经由本模块在受控 DSH 沙箱中调用只读药学 MCP 工具执行。
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import threading
from contextlib import nullcontext
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Callable
from uuid import uuid4

from deepseek_harness import DeepSeekHarness
from pydantic import BaseModel, ConfigDict, Field

from .analytics import build_monthly_facts, list_drugs
from .config import DATA_DIR, DEFAULT_MONTH, ROOT, SKILLS_DIR, VALID_REASONING_EFFORTS
from .ops_service import MCP_TOOL_CATALOG, get_effective_llm_settings, get_skill, list_skills

_SESSION_LOCKS_GUARD = threading.Lock()
_SESSION_LOCKS: dict[str, threading.Lock] = {}
MAX_LLM_IMAGES_PER_TURN = 6

# 固定模板报告与结构化监测技能：默认使用关闭思考模式以大幅缩短首字等待时间
FAST_REPORT_SKILLS: frozenset[str] = frozenset(
    {
        "catalog-governance-check",
        "prescription-audit-check",
        "syndrome-warning-report",
        "delivery-performance-report",
        "essential-drug-report",
        "restock-dispatch",
        "usage-anomaly-report",
    }
)

PUBLIC_DATA_SOURCE_LABELS: dict[str, str] = {
    "query_catalog_governance": "医疗机构药品目录治理监测数据",
    "query_prescription_audit_sample": "湖北省医共体处方双轨抽查数据",
    "query_provincial_audit_rules": "湖北省医疗机构自定义审方规则库（第一批）",
    "query_syndrome_warning": "公卫五大症候群哨点用药监测数据",
    "query_delivery_performance": "配送企业监管与招采履约监测数据",
    "query_essential_drug_analysis": "国家基本药物配备使用监测数据",
    "query_usage_anomaly": "药品药理分类用量异动监测数据",
    "query_supply_shortage": "患者缺药登记闭环台账",
    "query_inventory_forecast": "重点药品库存预警与余缺撮合数据",
    "query_prescription_demand": "脱敏门急诊处方消耗监测数据",
    "lookup_drug_monograph": "药品说明书与用药相互作用知识库",
    "get_locked_monthly_facts": "本期月度药事供需监测快照",
    "monthly_summary": "月度缺药与供需监测汇总数据",
    "render_redhead_docx": "药事分析报告生成引擎",
}

PUBLIC_TABLE_LABELS: dict[str, str] = {
    "catalog_governance_records": "医疗机构药品目录治理台账",
    "prescription_audit_samples": "医共体处方抽查脱敏样本库",
    "monitored_audit_prescriptions": "重点监控药品处方抽查脱敏样本库",
    "provincial_audit_rules": "湖北省自定义审核规则库",
    "drug_monographs": "药品说明书知识库",
    "drug_interactions": "用药相互作用（DDI）知识库",
    "drug_master": "国家标准药品主数据目录",
    "patient_shortage_requests": "患者缺药登记台账",
    "hospital_inventory": "医疗机构实时库存台账",
    "surplus_reports": "医院余缺上报与调剂台账",
    "delivery_orders": "药品采购配送履约单据库",
    "prescription_records": "脱敏门急诊处方消耗库",
}

PUBLIC_SCOPE_LABELS: dict[str, str] = {
    "hubei": "湖北省",
    "CITY_4212": "咸宁市",
    "CITY_4228": "恩施州",
    "COUNTY_421222": "通城县",
    "COUNTY_422828": "鹤峰县",
    "hf_lead": "鹤峰中心医院",
    "hf_rm": "鹤峰县容美镇中心卫生院",
    "hf_zm": "鹤峰县走马镇中心卫生院",
    "tc_lead": "通城县人民医院",
    "tc_js": "通城县隽水镇社区卫生服务中心",
    "tc_ms": "通城县麦市镇卫生院",
}

_ALL_SOURCE_ALIASES: dict[str, str] = {**PUBLIC_DATA_SOURCE_LABELS, **PUBLIC_TABLE_LABELS}
_KNOWN_IDENT_RE = re.compile(
    r"`?(?:mcp__pharmacy__)?("
    + "|".join(sorted((re.escape(k) for k in _ALL_SOURCE_ALIASES), key=len, reverse=True))
    + r")`?",
)
_GENERIC_MCP_RE = re.compile(r"`?mcp__[A-Za-z0-9_]+__([A-Za-z0-9_]+)`?")
_SCOPE_CODE_RE = re.compile(r"(?i)\bscope\s*=\s*`?[\"']?([A-Za-z0-9_-]+)[\"']?`?")
_AI_MONOGRAPH_RE = re.compile(r"AI\s*数智人药师说明书")
_CJK_SPACE_RE = re.compile(r"([\u4e00-\u9fff])\s+([\u4e00-\u9fff])")


def format_tools_as_sources(tools_used: list[str] | tuple[str, ...]) -> list[str]:
    """将底层只读工具名转换为可读的中文业务数据来源名称（去重保序）。"""
    labels: list[str] = []
    for raw in tools_used or []:
        key = str(raw or "").strip().removeprefix("mcp__pharmacy__")
        if not key:
            continue
        label = PUBLIC_DATA_SOURCE_LABELS.get(key) or PUBLIC_TABLE_LABELS.get(key) or key
        if label not in labels:
            labels.append(label)
    return labels


def sanitize_public_text(text: str, *, scope: str = "", scope_name: str = "") -> str:
    """清理模型输出中残留的底层 MCP 工具名、数据表名、scope 编码与旧版说明书称谓。"""
    if not text:
        return text

    def _replace_ident(match: re.Match[str]) -> str:
        ident = match.group(1)
        return _ALL_SOURCE_ALIASES.get(ident, ident)

    def _replace_generic_mcp(match: re.Match[str]) -> str:
        short = match.group(1)
        return _ALL_SOURCE_ALIASES.get(short, "药事监测数据平台")

    def _replace_scope(match: re.Match[str]) -> str:
        code = match.group(1)
        readable = PUBLIC_SCOPE_LABELS.get(code)
        if not readable and code == scope and scope_name:
            readable = scope_name
        return f"统计范围：{readable or code}"

    cleaned = _KNOWN_IDENT_RE.sub(_replace_ident, text)
    cleaned = _GENERIC_MCP_RE.sub(_replace_generic_mcp, cleaned)
    cleaned = _SCOPE_CODE_RE.sub(_replace_scope, cleaned)
    cleaned = _AI_MONOGRAPH_RE.sub("药品说明书", cleaned)
    # 剥离反引号后消除中文词之间多出的单个空格（如「经 药品说明书 核对」）
    if cleaned != text:
        cleaned = _CJK_SPACE_RE.sub(r"\1\2", cleaned)
        cleaned = _CJK_SPACE_RE.sub(r"\1\2", cleaned)
    return cleaned


def _get_session_lock(session_id: str) -> threading.Lock:
    with _SESSION_LOCKS_GUARD:
        lock = _SESSION_LOCKS.get(session_id)
        if lock is None:
            lock = threading.Lock()
            _SESSION_LOCKS[session_id] = lock
        return lock


def _normalize_reasoning_effort(value: str | None) -> str:
    clean = (value or "").strip().lower()
    if clean not in VALID_REASONING_EFFORTS:
        raise ValueError("思考深度仅支持：默认（留空）、off、low、high、max。")
    return clean

DISABLED_BUILTIN_PLUGINS = (
    "tool-plugin-manager tool-working-directory tool-bash tool-pwsh tool-jobs tool-fs "
    "tool-fs-search tool-agent-team tool-subagent-control tool-subagent tool-subagent-fork "
    "tool-workflow tool-todo tool-goal tool-web tool-office tool-schedule tool-ask-user "
    "agent-instructions skill-office session-telemetry-otel plugin-package-inventory-deepseek present"
)

SKILL_LIST = (
    "catalog-governance-check",
    "prescription-audit-check",
    "syndrome-warning-report",
    "delivery-performance-report",
    "essential-drug-report",
    "usage-anomaly-report",
    "monthly-redhead-report",
    "adhoc-topic-report",
    "shortage-substitution",
    "restock-dispatch",
)


def resolve_chat_skills(
    skill_hint: str = "adhoc-topic-report",
    skill_hints: list[str] | tuple[str, ...] | None = None,
) -> list[str]:
    """规范化对话技能列表：保留选择顺序、去重并过滤未启用/无效技能，至少保留一个有效技能。"""
    enabled_ids = [s["skill_id"] for s in list_skills(only_enabled=True)]
    valid_ids = set(enabled_ids) if enabled_ids else set(SKILL_LIST)
    candidates = list(skill_hints) if skill_hints else []
    if not candidates and skill_hint:
        candidates = [skill_hint]
    resolved: list[str] = []
    for item in candidates:
        if item in valid_ids and item not in resolved:
            resolved.append(item)
    if resolved:
        return resolved
    if "adhoc-topic-report" in valid_ids:
        return ["adhoc-topic-report"]
    return [enabled_ids[0]] if enabled_ids else ["adhoc-topic-report"]


def build_chat_prompt(
    active_skills: list[str],
    month: str,
    question: str,
    *,
    attachments: list[dict[str, Any]] | None = None,
) -> str:
    """将单技能、多技能或自由多模态提问组合为安全的沙箱指令；混用月报技能时要求输出 Markdown 而非纯 JSON。"""
    chat_skills = [s for s in active_skills if s != "monthly-redhead-report"]
    include_monthly = "monthly-redhead-report" in active_skills

    prefix = " ".join(f"/{s}" for s in chat_skills)
    if prefix:
        prefix += " "

    extra_notes: list[str] = []
    if include_monthly:
        extra_notes.append(
            "请同时调用 mcp__pharmacy__get_locked_monthly_facts 读取本期锁定月度事实快照，"
            "按月报口径以清晰 Markdown 分节输出（不要只输出纯 JSON）。"
        )
    if len(active_skills) > 1:
        extra_notes.append("请综合运用上述所有指定技能的核查维度，完整调用对应的只读药学 MCP 工具后再作答。")

    att_sections: list[str] = []
    if attachments:
        extra_notes.append("用户随本轮消息上传了图片或文档附件（见下方解析内容或随附图像块）。")
        for idx, att in enumerate(attachments, start=1):
            fname = att.get("filename", f"附件{idx}")
            kind = att.get("kind", "document")
            note = att.get("office_note") or ""
            text = (att.get("extracted_text") or "").strip()
            img_cnt = len(att.get("image_blocks") or [])
            header = f"[附件 {idx}：{fname}｜类型：{'图片' if kind == 'image' else '文档'}"
            if note:
                header += f"｜{note}"
            if img_cnt:
                header += f"｜随附 {img_cnt} 张图像输入"
            header += "]"
            if text:
                att_sections.append(f"{header}\n{text}")
            else:
                att_sections.append(header)

    extra_text = "".join(extra_notes)
    if attachments:
        if active_skills:
            guidance = (
                "请先查看并理解用户上传的图片或附件内容；仅当问题或附件涉及院内/省内实时库存、缺药登记、"
                "处方消耗、余缺撮合或药品说明书核查，或满足已选技能的必要核查项时，再调用对应的只读药学 MCP 工具，"
                "切勿为普通识图或无关问题调用业务查询工具："
            )
        else:
            guidance = (
                "请直接识别并理解用户上传的图片或附件内容来回答；仅当用户追问或内容明确涉及院内/省内实时库存、"
                "缺药台账、处方数据或药品说明书核查时，再按需调用对应的只读药学 MCP 工具，"
                "切勿为普通识图或无关问题调用业务查询工具："
            )
    elif active_skills:
        guidance = "请先调用合适的只读药学 MCP 工具获取真实数据，再回答用户问题："
    else:
        guidance = (
            "请根据用户的实际问题作答：如果问题涉及院内/省内实时库存、缺药登记、门急诊处方消耗、余缺撮合或药品说明书核查，"
            "必须先调用对应的只读药学 MCP 工具获取真实数据，绝不编造数字；"
            "如果只是追问上轮图片/附件内容、日常咨询或与院内/省内业务数据库无关的问题，请直接作答，不要无关调用药学查询工具："
        )

    base = (
        f"{prefix}当前统计默认月份为 {month}（样本覆盖 2026-09 至 2026-11 截至 2026-11-28）。"
        f"{extra_text}{guidance}\n{question}"
    )
    if att_sections:
        base += "\n\n【用户上传参考材料】\n" + "\n\n".join(att_sections)
    return base


def build_chat_content_blocks(
    full_prompt: str,
    attachments: list[dict[str, Any]] | None = None,
) -> str | list[dict[str, Any]]:
    """当存在图片或由本地 Office 引擎渲染的页面图像时，构建 SDK 原生多模态内容块数组。"""
    image_blocks: list[dict[str, Any]] = []
    for att in attachments or []:
        for block in att.get("image_blocks") or []:
            if len(image_blocks) >= MAX_LLM_IMAGES_PER_TURN:
                break
            if block.get("type") == "image" and block.get("data") and block.get("mimeType"):
                image_blocks.append(
                    {
                        "type": "image",
                        "data": str(block["data"]),
                        "mimeType": str(block["mimeType"]),
                    }
                )
    if not image_blocks:
        return full_prompt
    return [{"type": "text", "text": full_prompt}, *image_blocks]


class MonthlyDraft(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    overview: str = Field(min_length=20, max_length=600)
    disease_population_analysis: str = Field(min_length=20, max_length=600)
    forecast_and_matching: str = Field(min_length=20, max_length=600)
    followup_actions: str = Field(min_length=20, max_length=600)


def build_sandbox_patch(
    scope: str,
    trace_file: Path,
    locked_facts_file: Path | None = None,
    allowed_tools: list[str] | None = None,
) -> list[dict[str, Any]]:
    """构建只读药学沙箱补丁：禁用高危内置工具，仅挂载技能已授权的只读药学 MCP 工具。"""
    args = [
        str(ROOT / "backend" / "mcp_server.py"),
        scope,
        str(trace_file),
        str(locked_facts_file) if locked_facts_file is not None else "",
        ",".join(allowed_tools) if allowed_tools else "",
    ]
    return [
        *({"id": name, "disabled": True} for name in DISABLED_BUILTIN_PLUGINS.split()),
        {"id": "session-log-deepseek", "config": {"enabled": False}},
        {
            "id": "system-prompt",
            "config": {
                "personaPrefix": (
                    "你是部署在湖北省卫健委大数据中心架构下的「药事智能体」，"
                    "依托云药房库存与余缺数据、脱敏门急诊处方消耗数据及药品说明书与 DDI 知识库，提供专业药品供需监测、缺药备选核查与智能备药分析。"
                    "当问题涉及院内或省内实时库存、缺药登记、处方消耗、余缺撮合或药品说明书与相互作用核查时，必须先调用对应的只读药学 MCP 工具获取真实数据后再作答，绝不编造数字；"
                    "若用户仅要求识别或解读上传的图片/附件，或提出与院内/省内业务数据库无关的问题，请直接依据实际内容作答，不要无关调用药学查询工具。"
                    "【数据来源与措辞规范】在呈现给用户的正文、引用框、表格和「数据来源」说明中，绝不输出任何底层工具名、函数名、数据库表名或英文参数代码"
                    "（例如 mcp__pharmacy__*、query_*、lookup_*、get_locked_*、scope=hubei 等），必须改写为清晰易懂的中文业务数据来源名称"
                    "（如「湖北省医共体处方双轨抽查数据」「医疗机构药品目录清洗标注数据」「公卫五大症候群哨点用药监测数据」「配送企业监管与招采履约数据」「国家基本药物配备使用监测数据」「短缺药宏观储备预警与余缺撮合数据」「药品说明书与用药相互作用知识库」），"
                    "并用中文写明统计范围（如「湖北省」「咸宁市」「通城县人民医院」）；涉及说明书时统一称「药品说明书」。"
                    "【效率规范】当主业务查询工具返回的结果已包含完整统计数据、审方依据、临床信号或调剂方案时，单次调用主业务工具后直接整理成稿，严禁循环逐药重复调用 lookup_drug_monograph 或其他无关工具。"
                    "【报告章节结构规范】输出报告或专题数据分析时，按「总体概况 → 各分析维度数据核查 → 处置与改进建议」分节，每个分析维度单独使用清晰的二级或三级 Markdown 标题，系统将在对应章节正下方自动内嵌实时可视化数据图表；切勿在文末单独罗列图表占位符。"
                    "严守医疗合规红线：处方诊断不等同于疾病发病率；替代建议仅供医师与药师评估参考。"
                )
            },
        },
        {
            "insert": [
                {
                    "id": "pharmacy-dsh-tools",
                    "name": "@deepseek-ai/dsh-mcp-client",
                    "config": {
                        "serverName": "pharmacy",
                        "transport": "stdio",
                        "command": sys.executable,
                        "args": args,
                    },
                }
            ]
        },
    ]


def _prepare_workspace(job_dir: Path, skill_names: tuple[str, ...]) -> Path:
    """将运营后台已启用技能（优先数据库实时正文，兜底 .dsh/skills/）同步写入沙箱工作目录。"""
    workspace = job_dir / "workspace"
    skills_root = workspace / ".dsh" / "skills"
    skills_root.mkdir(parents=True, exist_ok=True)
    # 持久化工作区续聊时，先清除已停用或已删除的旧技能目录
    allowed_set = set(skill_names)
    for existing in skills_root.iterdir():
        if existing.is_dir() and existing.name not in allowed_set:
            shutil.rmtree(existing, ignore_errors=True)

    db_skills = {s["skill_id"]: s for s in list_skills(only_enabled=True)}
    for name in skill_names:
        dst = skills_root / name / "SKILL.md"
        if name in db_skills and db_skills[name].get("instruction_md"):
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(db_skills[name]["instruction_md"], encoding="utf-8")
            continue
        src = SKILLS_DIR / name / "SKILL.md"
        if src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
    return workspace


def _read_trace(trace_file: Path) -> list[dict[str, Any]]:
    if not trace_file.is_file():
        return []
    entries = []
    for line in trace_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            try:
                entries.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return entries


def _extract_json_object(raw: str) -> str:
    text = raw.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S | re.I)
    if fenced:
        return fenced.group(1)
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def conflicting_report_counts(text: str, facts: dict[str, Any]) -> list[str]:
    """核对明确标为本期或汇总的登记数。分院、分品规等明细要按对应范围核验。"""
    kpi = facts["shortage_kpi"]
    metrics = (
        (r"(?:患者)?(?:缺药登记|登记缺药|登记)", "笔", kpi["registered"]),
        (r"(?:缺药登记)?已满足", "笔", kpi["resolved"]),
        (r"(?:患者)?未满足", "笔", kpi["pending"]),
        (r"(?:患者)?待处理", "笔", kpi["open_requests"]),
        (r"(?:门急诊)?总处方", "张", facts["prescription_demand"]["total_pres_count"]),
    )
    conflicts = []
    for label, unit, expected in metrics:
        pattern = rf"(?:^|本期|本月|合计|共)\s*(?:全省|全院|试点)?(?:新增)?{label}(?:数|为|共|合计|：|\s)*([\d,]+)\s*{unit}"
        for number in re.findall(pattern, text):
            if int(number.replace(",", "")) != expected:
                conflicts.append(number)
    return conflicts


def verify_numbers_against_facts(text_blocks: list[str], facts: dict[str, Any]) -> tuple[bool, list[str]]:
    """数字白名单防幻觉校验：确认正文引用的关键数字均可回溯到事实快照或固定药学常数。"""
    num_re = re.compile(r"\d+(?:\.\d+)?")
    facts_str = json.dumps(facts, ensure_ascii=False)
    permitted = {Decimal(n) for n in num_re.findall(facts_str)}
    # 合法的固定公文/药学常数（日期起始1日、14天预测窗、2-8℃冷链、23个1假码、90天基线、14西药/11中成药、1:1比例等）
    domain_constants = {
        "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12",
        "14", "20", "23", "28", "30", "37", "60", "90", "100", "2026",
        "0.25", "0.5", "1.5", "2.5", "300",
    }
    permitted.update(Decimal(c) for c in domain_constants)

    unknown: list[str] = []
    combined = "\n".join(text_blocks)
    for token in num_re.findall(combined):
        val = Decimal(token)
        if val not in permitted and token not in unknown:
            unknown.append(token)
    unknown.extend(n for n in conflicting_report_counts(combined, facts) if n not in unknown)
    return len(unknown) == 0, unknown


def extract_referenced_drugs(text: str) -> list[dict[str, Any]]:
    """从智能体回复中识别提及的药品，返回可点击展开说明书抽屉的引用卡片。"""
    citations = []
    for d in list_drugs():
        if d["common_name"] in text or (d["trade_name"] and d["trade_name"] in text):
            citations.append(
                {
                    "std_drug_id": d["std_drug_id"],
                    "common_name": d["common_name"],
                    "trade_name": d["trade_name"],
                    "spec": d["spec"],
                    "category_l1": d["category_l1"],
                    "storage_note": d["storage_note"],
                    "amend_date": d["amend_date"],
                }
            )
    return citations[:6]


def run_monthly_report_skill(
    scope: str,
    month: str,
    facts: dict[str, Any],
    *, focus: str = "",
) -> dict[str, Any]:
    """触发药事智能体 DSH 的 /monthly-redhead-report 技能，生成经数字白名单核验的月报四段正文。"""
    cfg = get_effective_llm_settings()
    if not cfg["key_configured"]:
        raise RuntimeError("未检测到模型密钥，请在运营后台「模型与密钥配置」填写或在本机 .env 中配置 DEEPSEEK_API_KEY 后重试。")

    monthly_skill = get_skill("monthly-redhead-report")
    if monthly_skill is not None and not monthly_skill["enabled"]:
        raise ValueError("技能「月度供需报告」已在运营后台停用，请联系管理员。")
    allowed_tools = (monthly_skill or {}).get("allowed_tools") or ["get_locked_monthly_facts"]

    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(prefix="dsh-monthly-", dir=DATA_DIR) as temp:
        job_dir = Path(temp)
        workspace = _prepare_workspace(job_dir, ("monthly-redhead-report",))
        trace_file = job_dir / "trace.jsonl"
        facts_file = job_dir / "locked_facts.json"
        facts_file.write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
        patch_file = job_dir / "sandbox.patch.json"
        patch_file.write_text(
            json.dumps(build_sandbox_patch(scope, trace_file, facts_file, allowed_tools), ensure_ascii=False),
            encoding="utf-8",
        )

        prompt = (
            f"/monthly-redhead-report 请先调用 mcp__pharmacy__get_locked_monthly_facts，"
            f"基于 {facts['scope_name']} {month} 锁定事实快照起草 4 段公文月报正文，"
            f"只输出严格符合 schema 的 JSON 对象，正文所有数字必须出自快照。"
        )
        if focus:
            prompt += "\n用户指定的分析重点：" + json.dumps(focus, ensure_ascii=False) + "。请围绕该方向解读快照。缺少依据时说明，核验规则保持有效。"
        eff_effort = _normalize_reasoning_effort(str(cfg.get("reasoning_effort") or ""))
        harness_kwargs: dict[str, Any] = {
            "profile": "sdk",
            "provider": "deepseek-official",
            "model": str(cfg["model"]),
            "api_key": str(cfg["api_key"]),
            "base_url": str(cfg["base_url"]),
            "max_tokens": 8192,
            "dsh_home": str(job_dir / "home"),
            "cwd": str(workspace),
            "env": {"AGENTS_HOME": str(job_dir / "agents")},
            "patches": (str(patch_file),),
            "request_timeout_seconds": int(cfg["request_timeout_seconds"]),
        }
        if eff_effort:
            harness_kwargs["reasoning_effort"] = eff_effort
        with DeepSeekHarness(**harness_kwargs) as harness:
            result = harness.run(prompt)

        if result.finish_reason != "completed":
            raise RuntimeError(f"药事智能体未完成执行：{result.final_response or result.finish_reason}")

        traces = _read_trace(trace_file)
        if not any(t["tool"] == "get_locked_monthly_facts" for t in traces):
            raise ValueError("药事智能体未调用只读数据快照工具，已中止出稿以防幻觉。")

        raw_json = _extract_json_object(result.final_response or "")
        draft = MonthlyDraft.model_validate_json(raw_json)
        blocks = [
            draft.overview,
            draft.disease_population_analysis,
            draft.forecast_and_matching,
            draft.followup_actions,
        ]
        if cfg["number_whitelist_enabled"]:
            ok, unknown_nums = verify_numbers_against_facts(blocks, facts)
            if not ok:
                raise ValueError(f"正文包含快照以外的未核验数字（{', '.join(unknown_nums[:6])}），已拦截出稿，请重试。")

        sanitized_draft = {
            k: sanitize_public_text(v, scope=scope, scope_name=facts.get("scope_name", ""))
            if isinstance(v, str)
            else v
            for k, v in draft.model_dump().items()
        }
        return {
            "draft": sanitized_draft,
            "tools_used": [t["tool"] for t in traces],
            "trace_steps": traces,
            "verified_numbers": False,  # 自由文本仅通过数值筛查，仍需人工复核。
            "model": str(cfg["model"]),
        }


def _extract_stream_event(
    event: dict[str, Any],
    *,
    tool_label_map: dict[str, str],
    seen_trace_count: int,
    emitted_text_started: bool,
    allow_without_trace: bool = False,
) -> dict[str, Any] | None:
    """将 DSH session.event 映射为前端 SSE 事件；跳过含 tool_use 的中间过渡语句防闪跳。"""
    ev_type = event.get("type")
    if ev_type == "tool/call":
        raw_name = str(event.get("data", {}).get("name") or "")
        if raw_name.startswith("mcp__pharmacy__"):
            short_name = raw_name.removeprefix("mcp__pharmacy__")
            return {
                "type": "tool_call",
                "tool": short_name,
                "label": tool_label_map.get(short_name, short_name),
            }
        return None
    if ev_type != "assistant/message" or (not seen_trace_count and not allow_without_trace):
        return None
    message = event.get("data", {}).get("message", {})
    blocks = message.get("content", [])
    if not isinstance(blocks, list):
        return None
    if any(isinstance(b, dict) and b.get("type") in ("tool_use", "tool-call") for b in blocks):
        return None
    text_parts = [
        str(b.get("text") or "")
        for b in blocks
        if isinstance(b, dict) and b.get("type") == "text" and b.get("text")
    ]
    if not text_parts:
        return None
    chunk = "".join(text_parts)
    if not emitted_text_started:
        chunk = chunk.lstrip()
    return {"type": "token", "text": chunk} if chunk else None


def _extract_thinking_chunks(event: dict[str, Any]) -> list[str]:
    """提取 assistant/message 中的真实思考过程块（兼容 DSH reasoning 与 thinking 字段）。"""
    if event.get("type") != "assistant/message":
        return []
    message = event.get("data", {}).get("message", {})
    blocks = message.get("content", [])
    if not isinstance(blocks, list):
        return []
    out: list[str] = []
    for b in blocks:
        if not isinstance(b, dict):
            continue
        btype = b.get("type")
        if btype == "reasoning":
            t = str(b.get("text") or b.get("reasoning") or "").strip()
        elif btype == "thinking":
            t = str(b.get("thinking") or b.get("text") or "").strip()
        else:
            continue
        if t:
            out.append(t)
    return out


def run_workbuddy_chat(
    scope: str,
    question: str,
    *,
    skill_hint: str = "adhoc-topic-report",
    skill_hints: list[str] | tuple[str, ...] | None = None,
    month: str = DEFAULT_MONTH,
    on_event: Callable[[dict[str, Any]], None] | None = None,
    session_id: str | None = None,
    resume_session: bool = False,
    session_dir: Path | None = None,
    model: str | None = None,
    reasoning_effort: str | None = None,
    attachments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """运行「药事智能体 DSH」对话问数与专题分析，支持持久化会话恢复、多模态图片/附件、模型切换、思考深度及实时推送轨迹。"""
    cfg = get_effective_llm_settings()
    if not cfg["key_configured"]:
        raise RuntimeError("未检测到模型密钥，请在运营后台「模型与密钥配置」填写或在本机 .env 中配置 DEEPSEEK_API_KEY 后重试。")

    effective_model = (model or "").strip() or str(cfg["model"])
    if len(effective_model) > 80 or any(ch.isspace() or ord(ch) < 32 for ch in effective_model):
        raise ValueError("模型标识格式无效。")

    if reasoning_effort is not None:
        effective_effort = _normalize_reasoning_effort(reasoning_effort)
    else:
        effective_effort = _normalize_reasoning_effort(str(cfg.get("reasoning_effort") or ""))

    requested_ids = list(skill_hints) if skill_hints else ([skill_hint] if skill_hint else [])
    for sid in requested_ids:
        rec = get_skill(sid)
        if rec is not None and not rec["enabled"]:
            raise ValueError(f"技能「{rec['name']}」已在运营后台停用，请联系管理员。")

    enabled_skills = list_skills(only_enabled=True)
    enabled_map = {s["skill_id"]: s for s in enabled_skills}
    if requested_ids:
        active_skills = resolve_chat_skills(skill_hint, skill_hints)
    else:
        # 未显式指定技能时交由模型按实际问题决定是否调用只读药学工具，不强制套用 /adhoc-topic-report
        active_skills = []

    # 固定模板监测报告技能在未显式指定思考深度且非 reasoner 模型时默认关闭长思维链，提升响应速度
    if (
        not effective_effort
        and effective_model != "deepseek-reasoner"
        and len(active_skills) == 1
        and active_skills[0] in FAST_REPORT_SKILLS
    ):
        effective_effort = "off"

    allowed_tools: list[str] = []
    tool_source_ids = active_skills or [
        s["skill_id"] for s in enabled_skills if s.get("category") != "report"
    ]
    for sid in tool_source_ids:
        for tool_name in (enabled_map.get(sid) or {}).get("allowed_tools") or []:
            if tool_name not in allowed_tools:
                allowed_tools.append(tool_name)
    if "monthly-redhead-report" in active_skills and "get_locked_monthly_facts" not in allowed_tools:
        allowed_tools.append("get_locked_monthly_facts")
    workspace_skills = tuple(enabled_map.keys()) if enabled_map else SKILL_LIST

    facts = build_monthly_facts(scope, month)
    att_list = list(attachments or [])

    def emit(ev: dict[str, Any]) -> None:
        if on_event:
            on_event(ev)

    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    use_persistent = bool(session_id and session_dir is not None)
    lock_ctx = _get_session_lock(session_id) if (use_persistent and session_id) else nullcontext()

    with lock_ctx:
        if use_persistent and session_dir is not None:
            session_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            dir_ctx = nullcontext(str(session_dir))
        else:
            dir_ctx = TemporaryDirectory(prefix="dsh-chat-", dir=DATA_DIR)

        with dir_ctx as work_root:
            job_dir = Path(work_root)
            workspace = _prepare_workspace(job_dir, workspace_skills)
            traces_dir = job_dir / "traces"
            traces_dir.mkdir(parents=True, exist_ok=True)
            trace_file = traces_dir / f"trace-{uuid4().hex[:12]}.jsonl"
            patch_file = job_dir / "sandbox.patch.json"
            facts_file = job_dir / "locked_facts.json"
            facts_file.write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
            patch_file.write_text(
                json.dumps(build_sandbox_patch(scope, trace_file, facts_file, allowed_tools or None), ensure_ascii=False),
                encoding="utf-8",
            )

            seen_trace_count = 0
            trace_lock = threading.Lock()
            stop_watch = threading.Event()
            thinking_parts: list[str] = []

            def flush_new_traces() -> None:
                nonlocal seen_trace_count
                with trace_lock:
                    traces = _read_trace(trace_file)
                    while seen_trace_count < len(traces):
                        t = traces[seen_trace_count]
                        emit(
                            {
                                "type": "tool_result",
                                "tool": t["tool"],
                                "label": t["label"],
                                "summary": t["summary"],
                                "args": t["args"],
                            }
                        )
                        seen_trace_count += 1

            def watch_trace() -> None:
                while not stop_watch.wait(0.35):
                    flush_new_traces()

            tool_label_map = {t["id"]: t["label"] for t in MCP_TOOL_CATALOG}
            emitted_text_started = False

            def handle_notification(note) -> None:
                nonlocal emitted_text_started
                flush_new_traces()
                if note.method != "session.event":
                    return
                event = note.payload.get("event", {})
                for chunk in _extract_thinking_chunks(event):
                    if chunk not in thinking_parts:
                        thinking_parts.append(chunk)
                        emit({"type": "thinking", "text": chunk})
                mapped = _extract_stream_event(
                    event,
                    tool_label_map=tool_label_map,
                    seen_trace_count=seen_trace_count,
                    emitted_text_started=emitted_text_started,
                    allow_without_trace=bool(att_list) or not active_skills,
                )
                if mapped:
                    if mapped["type"] == "token":
                        emitted_text_started = True
                        mapped = {
                            **mapped,
                            "text": sanitize_public_text(
                                mapped["text"],
                                scope=scope,
                                scope_name=facts.get("scope_name", ""),
                            ),
                        }
                    emit(mapped)

            full_prompt = build_chat_prompt(active_skills, month, question, attachments=att_list or None)
            payload_input = build_chat_content_blocks(full_prompt, att_list or None)

            has_image_att = any(a.get("kind") == "image" for a in att_list)
            if has_image_att:
                init_status = "正在查看图片并思考..."
            elif att_list:
                init_status = "正在读取附件并思考..."
            elif active_skills:
                init_status = "正在分析问题并按需调用只读药学工具..."
            else:
                init_status = "正在思考..."
            emit({"type": "status", "message": init_status})
            watcher = threading.Thread(target=watch_trace, daemon=True)
            watcher.start()
            resumed_ok = False
            try:
                harness_kwargs: dict[str, Any] = {
                    "profile": "sdk",
                    "provider": "deepseek-official",
                    "model": effective_model,
                    "api_key": str(cfg["api_key"]),
                    "base_url": str(cfg["base_url"]),
                    "max_tokens": 8192,
                    "dsh_home": str(job_dir / "home"),
                    "cwd": str(workspace),
                    "env": {"AGENTS_HOME": str(job_dir / "agents")},
                    "patches": (str(patch_file),),
                    "request_timeout_seconds": int(cfg["request_timeout_seconds"]),
                }
                if effective_effort:
                    harness_kwargs["reasoning_effort"] = effective_effort

                with DeepSeekHarness(**harness_kwargs) as harness:
                    if use_persistent and session_id:
                        if resume_session:
                            try:
                                session = harness.resume_session(session_id)
                                resumed_ok = True
                                resume_status = (
                                    "已恢复会话上下文，正在查看图片并思考..."
                                    if has_image_att
                                    else ("已恢复会话上下文，正在读取附件并思考..." if att_list else "已恢复会话上下文，正在思考...")
                                )
                                emit({"type": "status", "message": resume_status})
                            except Exception:
                                session = harness.start_session(session_id)
                                resumed_ok = False
                        else:
                            session = harness.start_session(session_id)
                        result = session.run(payload_input, on_notification=handle_notification)
                    else:
                        result = harness.run(payload_input, on_notification=handle_notification)
            finally:
                stop_watch.set()
                watcher.join(timeout=1.0)
                flush_new_traces()

            if result.finish_reason != "completed":
                raise RuntimeError(f"药事智能体未完成回答：{result.final_response or result.finish_reason}")

            answer = sanitize_public_text(
                (result.final_response or "").strip(),
                scope=scope,
                scope_name=facts.get("scope_name", ""),
            )
            traces = _read_trace(trace_file)
            actual_tools = {t["tool"] for t in traces}
            missing_tools = []
            for sid in active_skills:
                req_tool = (enabled_map.get(sid) or {}).get("required_tool") or ""
                if req_tool and req_tool not in actual_tools:
                    missing_tools.append(req_tool)
            # 显式指定药学技能且无附件时，要求至少调用 1 个只读 MCP 工具并满足必选工具约束；自由问答或随附图片/文档时按实际需要决定是否调库
            if (active_skills and not att_list and not actual_tools) or missing_tools:
                raise ValueError("缺少该项分析所需的数据查询回执，请重新核查。")
            cited_ids = {
                t["args"].get("std_drug_id") for t in traces if t["tool"] == "lookup_drug_monograph"
            }
            citations = [d for d in extract_referenced_drugs(answer) if d["std_drug_id"] in cited_ids]

            return {
                "question": question,
                "skill": active_skills[0] if active_skills else ("multimodal-chat" if att_list else "general-chat"),
                "skills": active_skills,
                "answer": answer,
                "thinking_text": "\n\n".join(thinking_parts).strip(),
                "tools_used": [t["tool"] for t in traces],
                "trace_steps": [
                    {"tool": t["tool"], "label": t["label"], "summary": t["summary"], "args": t["args"]}
                    for t in traces
                ],
                "monograph_citations": citations,
                "attachments": [a["public"] for a in att_list if "public" in a],
                "model": effective_model,
                "reasoning_effort": effective_effort,
                "sdk_session_id": session_id or "",
                "sdk_session_resumed": resumed_ok,
                "scope": scope,
                "scope_name": facts["scope_name"],
                "month": month,
                "can_export_brief": True,
                "_facts": facts,
            }


def friendly_agent_error(exc: Exception) -> str:
    msg = str(exc)
    low = msg.lower()
    if any(k in low for k in ("401", "unauthorized", "invalid api key", "authentication_error")):
        return "模型接口未接受当前 API Key，请检查运营后台「模型与密钥配置」或本机 .env 配置。"
    if "402" in msg or "insufficient balance" in low:
        return "DeepSeek 账户余额不足，任务未完成。"
    if "429" in msg or "rate_limit" in low:
        return "模型接口当前限流，请稍等几秒后重试。"
    if "reasoning effort" in low or "reasoning_effort" in low:
        return "当前模型不支持所选思考深度，请切换为「模型默认」或其他档位后重试。"
    if any(k in low for k in ("image_url", "vision", "multimodal", "does not support image", "unsupported image")):
        return "当前配置的模型不支持直接读取图片，请在运营后台切换支持视觉输入的模型，或改用文本/Word/Excel 附件。"
    if isinstance(exc, ValueError) and ("快照" in msg or "未核验数字" in msg or "未调用" in msg or "停用" in msg or "思考深度" in msg or "附件" in msg):
        return msg
    return f"药事智能体执行未完成：{msg[:160]}"
