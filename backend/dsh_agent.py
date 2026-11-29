"""统一的「药事智能体 DSH」核心运行器（DeepSeek Harness SDK + 只读沙箱 + 数字白名单核验）。

所有定期红头月报编制与领导专题问数/替代核查/余缺调剂/审方复核/数据体检，
全部统一经由本模块在受控 DSH 沙箱中调用 5 个只读 MCP 工具执行。
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import threading
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Callable

from deepseek_harness import DeepSeekHarness
from pydantic import BaseModel, ConfigDict, Field

from .analytics import build_monthly_facts, list_drugs
from .config import DATA_DIR, DEFAULT_MONTH, ROOT, SKILLS_DIR, get_llm_settings

DISABLED_BUILTIN_PLUGINS = (
    "tool-plugin-manager tool-working-directory tool-bash tool-pwsh tool-jobs tool-fs "
    "tool-fs-search tool-agent-team tool-subagent-control tool-subagent tool-subagent-fork "
    "tool-workflow tool-todo tool-goal tool-web tool-office tool-schedule tool-ask-user "
    "agent-instructions skill-office session-telemetry-otel plugin-package-inventory-deepseek present"
)

SKILL_LIST = (
    "monthly-redhead-report",
    "adhoc-topic-report",
    "shortage-substitution",
    "restock-dispatch",
    "audit-evidence",
    "data-quality-check",
)


class MonthlyDraft(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    overview: str = Field(min_length=20, max_length=600)
    disease_population_analysis: str = Field(min_length=20, max_length=600)
    forecast_and_matching: str = Field(min_length=20, max_length=600)
    audit_and_safety: str = Field(min_length=20, max_length=600)
    followup_actions: str = Field(min_length=20, max_length=600)


def build_sandbox_patch(scope: str, trace_file: Path, locked_facts_file: Path | None = None) -> list[dict[str, Any]]:
    """构建只读药学沙箱补丁：禁用高危内置工具，仅挂载 5 个只读药学 MCP 工具。"""
    args = [str(ROOT / "backend" / "mcp_server.py"), scope, str(trace_file)]
    if locked_facts_file is not None:
        args.append(str(locked_facts_file))
    return [
        *({"id": name, "disabled": True} for name in DISABLED_BUILTIN_PLUGINS.split()),
        {"id": "session-log-deepseek", "config": {"enabled": False}},
        {
            "id": "system-prompt",
            "config": {
                "personaPrefix": (
                    "你是部署在湖北省卫健委大数据中心架构下的「药事智能体」，"
                    "依托云药房6表、脱敏审方2表与 AI 数智人药师 37 字段说明书知识库提供专业药事分析。"
                    "你必须先调用绑定的只读药学 MCP 工具获取真实数据后再作答，绝不编造数字，"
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
    workspace = job_dir / "workspace"
    for name in skill_names:
        src = SKILLS_DIR / name / "SKILL.md"
        if src.is_file():
            dst = workspace / ".dsh" / "skills" / name / "SKILL.md"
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
        (r"(?:门急诊)?总处方", "张", facts["audit_kpis"]["total_cnt"]),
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
    # 合法的固定公文/药学常数（日期起始1日、14天预测窗、2-8℃冷链、23个1假码、37字段说明书、90天基线、14西药/11中成药、1:1比例等）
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
    """从智能体回复中识别提及的药品，返回可点击展开 37 字段说明书抽屉的引用卡片。"""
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
) -> dict[str, Any]:
    """触发药事智能体 DSH 的 /monthly-redhead-report 技能，生成经数字白名单核验的月报五段正文。"""
    cfg = get_llm_settings()
    if not cfg["key_configured"]:
        raise RuntimeError("未检测到 DEEPSEEK_API_KEY，请在本机 .env 中配置后重试。")

    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(prefix="dsh-monthly-", dir=DATA_DIR) as temp:
        job_dir = Path(temp)
        workspace = _prepare_workspace(job_dir, ("monthly-redhead-report",))
        trace_file = job_dir / "trace.jsonl"
        facts_file = job_dir / "locked_facts.json"
        facts_file.write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
        patch_file = job_dir / "sandbox.patch.json"
        patch_file.write_text(
            json.dumps(build_sandbox_patch(scope, trace_file, facts_file), ensure_ascii=False),
            encoding="utf-8",
        )

        prompt = (
            f"/monthly-redhead-report 请先调用 mcp__pharmacy__get_locked_monthly_facts，"
            f"基于 {facts['scope_name']} {month} 锁定事实快照起草 5 段公文月报正文，"
            f"只输出严格符合 schema 的 JSON 对象，正文所有数字必须出自快照。"
        )
        with DeepSeekHarness(
            profile="sdk",
            provider="deepseek-official",
            model=str(cfg["model"]),
            api_key=str(cfg["api_key"]),
            base_url=str(cfg["base_url"]),
            max_tokens=8192,
            dsh_home=str(job_dir / "home"),
            cwd=str(workspace),
            env={"AGENTS_HOME": str(job_dir / "agents")},
            patches=(str(patch_file),),
            request_timeout_seconds=90,
        ) as harness:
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
            draft.audit_and_safety,
            draft.followup_actions,
        ]
        ok, unknown_nums = verify_numbers_against_facts(blocks, facts)
        if not ok:
            raise ValueError(f"正文包含快照以外的未核验数字（{', '.join(unknown_nums[:6])}），已拦截出稿，请重试。")

        return {
            "draft": draft.model_dump(),
            "tools_used": [t["tool"] for t in traces],
            "trace_steps": traces,
            "verified_numbers": False,  # 自由文本仅通过数值筛查，仍需人工复核。
            "model": str(cfg["model"]),
        }


def run_workbuddy_chat(
    scope: str,
    question: str,
    *,
    skill_hint: str = "adhoc-topic-report",
    month: str = DEFAULT_MONTH,
    on_event: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """运行「药事智能体 DSH」对话问数与专题分析，支持实时推送工具调用轨迹，并输出可转红头专报的结构化载荷。"""
    cfg = get_llm_settings()
    if not cfg["key_configured"]:
        raise RuntimeError("未检测到 DEEPSEEK_API_KEY，请在本机 .env 中配置后重试。")

    facts = build_monthly_facts(scope, month)

    def emit(ev: dict[str, Any]) -> None:
        if on_event:
            on_event(ev)

    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(prefix="dsh-chat-", dir=DATA_DIR) as temp:
        job_dir = Path(temp)
        workspace = _prepare_workspace(job_dir, SKILL_LIST)
        trace_file = job_dir / "trace.jsonl"
        patch_file = job_dir / "sandbox.patch.json"
        facts_file = job_dir / "locked_facts.json"
        facts_file.write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
        patch_file.write_text(
            json.dumps(build_sandbox_patch(scope, trace_file, facts_file), ensure_ascii=False),
            encoding="utf-8",
        )

        seen_trace_count = 0
        trace_lock = threading.Lock()
        stop_watch = threading.Event()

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

        def handle_notification(note) -> None:
            flush_new_traces()
            if note.method != "session.event":
                return
            event = note.payload.get("event", {})
            if event.get("type") != "assistant/message":
                return
            message = event.get("data", {}).get("message", {})
            for block in message.get("content", []):
                if block.get("type") == "text" and block.get("text") and seen_trace_count:
                    emit({"type": "token", "text": block["text"]})

        skill_prefix = f"/{skill_hint} " if skill_hint in SKILL_LIST else "/adhoc-topic-report "
        full_prompt = (
            f"{skill_prefix}当前统计默认月份为 {month}（样本覆盖 2026-09 至 2026-11 截至 2026-11-28）。"
            f"请先调用合适的只读药学 MCP 工具获取真实数据，再回答用户问题：\n{question}"
        )

        emit({"type": "status", "message": "药事智能体正在解析问题并规划只读药学工具..."})
        watcher = threading.Thread(target=watch_trace, daemon=True)
        watcher.start()
        try:
            with DeepSeekHarness(
                profile="sdk",
                provider="deepseek-official",
                model=str(cfg["model"]),
                api_key=str(cfg["api_key"]),
                base_url=str(cfg["base_url"]),
                max_tokens=8192,
                dsh_home=str(job_dir / "home"),
                cwd=str(workspace),
                env={"AGENTS_HOME": str(job_dir / "agents")},
                patches=(str(patch_file),),
                request_timeout_seconds=90,
            ) as harness:
                result = harness.run(full_prompt, on_notification=handle_notification)
        finally:
            stop_watch.set()
            watcher.join(timeout=1.0)
            flush_new_traces()
        if result.finish_reason != "completed":
            raise RuntimeError(f"药事智能体未完成回答：{result.final_response or result.finish_reason}")

        answer = (result.final_response or "").strip()
        traces = _read_trace(trace_file)
        required_tools = {
            "data-quality-check": "check_data_quality",
            "shortage-substitution": "lookup_drug_monograph",
            "restock-dispatch": "query_inventory_forecast",
            "audit-evidence": "query_prescription_audit",
        }
        actual_tools = {t["tool"] for t in traces}
        required = required_tools.get(skill_hint)
        if not actual_tools or (required and required not in actual_tools):
            raise ValueError("缺少该项分析所需的数据查询回执，请重新核查。")
        cited_ids = {
            t["args"].get("std_drug_id") for t in traces if t["tool"] == "lookup_drug_monograph"
        }
        citations = [d for d in extract_referenced_drugs(answer) if d["std_drug_id"] in cited_ids]

        return {
            "question": question,
            "skill": skill_hint,
            "answer": answer,
            "tools_used": [t["tool"] for t in traces],
            "trace_steps": [
                {"tool": t["tool"], "label": t["label"], "summary": t["summary"], "args": t["args"]}
                for t in traces
            ],
            "monograph_citations": citations,
            "model": str(cfg["model"]),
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
        return "DeepSeek 未接受当前 API Key，请检查本机 .env 配置。"
    if "402" in msg or "insufficient balance" in low:
        return "DeepSeek 账户余额不足，任务未完成。"
    if "429" in msg or "rate_limit" in low:
        return "模型接口当前限流，请稍等几秒后重试。"
    if isinstance(exc, ValueError) and ("快照" in msg or "未核验数字" in msg or "未调用" in msg):
        return msg
    return f"药事智能体执行未完成：{msg[:160]}"
