"""报告任务管理、专题红头专报一键导出与 3 份可带走红头样稿预生成。"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import shutil
from contextlib import contextmanager
from tempfile import TemporaryDirectory
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from .analytics import build_monthly_facts, get_monograph_detail
from .charts import build_report_charts, hydrate_report_charts_anchors
from .config import (
    DEFAULT_MONTH,
    DSH_SESSIONS_DIR,
    PACKAGED_SAMPLES_DIR,
    PROVINCE_SCOPE,
    REPORTS_DIR,
    SAMPLES_DIR,
)
from .db import get_conn
from .dsh_agent import conflicting_report_counts, friendly_agent_error, run_monthly_report_skill
from .ops_service import get_effective_llm_settings
from .redhead_docx import render_redhead_docx


def report_file_path(job_id: str) -> Path:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    return REPORTS_DIR / f"{job_id}.docx"


def create_monthly_job(scope: str, month: str, template_type: str, *, focus: str = "") -> tuple[str, bool]:
    facts = build_monthly_facts(scope, month)
    cfg = get_effective_llm_settings()
    year_s, mon_s = month.split("-")
    title = (
        f"{year_s}年{int(mon_s)}月湖北省试点医共体药品供需监测月报"
        if template_type == "provincial_monthly"
        else f"{facts['scope_name']}{year_s}年{int(mon_s)}月缺药与备药月报"
    )
    focus = focus.strip()
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            """
            SELECT r.id FROM reports r LEFT JOIN monthly_report_focus f ON f.report_id=r.id
            WHERE scope=? AND month=? AND template_type=? AND status IN ('queued','running') AND COALESCE(f.focus,'')=?
            """,
            (scope, month, template_type, focus),
        ).fetchone()
        if existing:
            return existing["id"], False
        job_id = f"RPT-{uuid4().hex[:10].upper()}"
        conn.execute(
            """
            INSERT INTO reports(
                id, scope, template_type, month, title, created_at, status,
                facts_json, model
            ) VALUES (?,?,?,?,?,?,'queued',?,?)
            """,
            (
                job_id,
                scope,
                template_type,
                month,
                title,
                datetime.now().astimezone().isoformat(timespec="seconds"),
                json.dumps(facts, ensure_ascii=False),
                str(cfg["model"]),
            ),
        )
        if focus:
            conn.execute("INSERT INTO monthly_report_focus VALUES (?,?)", (job_id, focus))
    return job_id, True


def run_monthly_job(job_id: str) -> None:
    try:
        with get_conn() as conn:
            row = conn.execute("SELECT r.*, f.focus FROM reports r LEFT JOIN monthly_report_focus f ON f.report_id=r.id WHERE r.id=?", (job_id,)).fetchone()
            if not row:
                return
            facts = json.loads(row["facts_json"])
            scope = row["scope"]
            month = row["month"]
            template_type = row["template_type"]
            conn.execute("UPDATE reports SET status='running' WHERE id=?", (job_id,))

        agent_out = run_monthly_report_skill(scope, month, facts, focus=row["focus"] or "")
        out_path = report_file_path(job_id)
        staging = out_path.with_suffix(".partial.docx")
        plain_tpl = "plain_provincial_monthly" if template_type == "provincial_monthly" else "plain_hospital_monthly"
        render_redhead_docx(staging, facts, agent_out["draft"], template_type=plain_tpl)
        staging.replace(out_path)

        with get_conn() as conn:
            conn.execute(
                """
                UPDATE reports
                SET status='ready', draft_json=?, docx_path=?, tools_used_json=?,
                    verified_numbers=?, model=?
                WHERE id=?
                """,
                (
                    json.dumps(agent_out["draft"], ensure_ascii=False),
                    str(out_path),
                    json.dumps(agent_out["tools_used"], ensure_ascii=False),
                    1 if agent_out["verified_numbers"] else 0,
                    agent_out["model"],
                    job_id,
                ),
            )
    except Exception as exc:
        with get_conn() as conn:
            conn.execute(
                "UPDATE reports SET status='failed', error=? WHERE id=?",
                (friendly_agent_error(exc), job_id),
            )
    finally:
        report_file_path(job_id).with_suffix(".partial.docx").unlink(missing_ok=True)


def archive_answer(result: dict[str, Any], facts: dict[str, Any]) -> str:
    turn_id = uuid4().hex
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO agent_sessions (id,scope,title,created_at,updated_at,messages_json,last_facts_json)
               VALUES (?,?,?,?,?,?,?)""",
            (turn_id, result["scope"], result["question"], now, now,
             json.dumps([result], ensure_ascii=False), json.dumps(facts, ensure_ascii=False)),
        )
    return turn_id


def read_answer(turn_id: str, scope: str, month: str) -> tuple[dict, dict]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM agent_sessions WHERE id=? AND scope=?", (turn_id, scope)).fetchone()
    if not row:
        raise ValueError("找不到当前范围的回答。")
    result = json.loads(row["messages_json"])[-1]
    if result["month"] != month:
        raise ValueError("原回答与当前统计月份不一致。")
    return result, json.loads(row["last_facts_json"])


def thread_session_dir(thread_id: str) -> Path:
    """返回持久化对话线程对应的独立 DeepSeek Harness 会话目录。"""
    safe_id = "".join(ch for ch in thread_id if ch.isalnum() or ch in ("-", "_"))[:64]
    if not safe_id:
        raise ValueError("会话标识无效。")
    target = (DSH_SESSIONS_DIR / safe_id).resolve()
    if DSH_SESSIONS_DIR.resolve() not in target.parents:
        raise ValueError("会话目录路径越界。")
    return target


def _enrich_turn_report_charts(turns: list[dict[str, Any]], scope: str, month: str) -> list[dict[str, Any]]:
    """为已持久化历史报告轮次实时补齐确定性图表及正文章节锚点元数据。"""
    for tr in turns:
        res = tr.get("result")
        if not isinstance(res, dict) or tr.get("error"):
            continue
        existing_charts = res.get("report_charts")
        if isinstance(existing_charts, list):
            if existing_charts:
                res["report_charts"] = hydrate_report_charts_anchors(existing_charts)
            continue
        try:
            res["report_charts"] = build_report_charts(
                scope,
                str(res.get("month") or month or DEFAULT_MONTH),
                skill=str(res.get("skill") or tr.get("skillId") or ""),
                skills=res.get("skills") or tr.get("skillIds") or [],
                tools_used=res.get("tools_used") or [],
                question=str(tr.get("question") or res.get("question") or ""),
            )
        except Exception:
            res["report_charts"] = []
    return turns


def _row_to_thread(row) -> dict[str, Any]:
    turns = _enrich_turn_report_charts(
        json.loads(row["turns_json"] or "[]"),
        str(row["scope"]),
        str(row["month"]),
    )
    updated_iso = str(row["updated_at"] or "")
    updated_label = updated_iso[11:16] if len(updated_iso) >= 16 else updated_iso
    return {
        "id": row["id"],
        "scope": row["scope"],
        "portal": row["portal"],
        "month": row["month"],
        "title": row["title"],
        "sdk_session_id": row["sdk_session_id"],
        "sdk_session_ready": bool(row["sdk_session_ready"]),
        "reasoning_effort": row["reasoning_effort"] or "",
        "created_at": row["created_at"],
        "updated_at": updated_iso,
        "updatedAt": updated_label,
        "turns": turns,
    }


def list_threads(scope: str, *, month: str = "", portal: str = "") -> list[dict[str, Any]]:
    clauses = ["scope = ?"]
    params: list[Any] = [scope]
    if month:
        clauses.append("month = ?")
        params.append(month)
    if portal:
        clauses.append("portal = ?")
        params.append(portal)
    sql = f"SELECT * FROM agent_threads WHERE {' AND '.join(clauses)} ORDER BY updated_at DESC, rowid DESC LIMIT 40"
    with get_conn() as conn:
        rows = conn.execute(sql, tuple(params)).fetchall()
    return [_row_to_thread(r) for r in rows]


def get_thread(thread_id: str, scope: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM agent_threads WHERE id = ? AND scope = ?",
            (thread_id, scope),
        ).fetchone()
    return _row_to_thread(row) if row else None


def save_thread_turn(
    *,
    thread_id: str,
    scope: str,
    portal: str,
    month: str,
    title: str,
    turn_record: dict[str, Any],
    sdk_session_id: str,
    sdk_session_ready: bool,
    reasoning_effort: str = "",
) -> dict[str, Any]:
    """将本轮问答持久化至 agent_threads，刷新浏览器或重启后可直接恢复并续聊。"""
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM agent_threads WHERE id = ? AND scope = ?",
            (thread_id, scope),
        ).fetchone()
        if existing:
            turns = json.loads(existing["turns_json"] or "[]")
            replaced = False
            for idx, item in enumerate(turns):
                if item.get("id") == turn_record.get("id"):
                    turns[idx] = turn_record
                    replaced = True
                    break
            if not replaced:
                turns.append(turn_record)
            next_ready = 1 if (sdk_session_ready or bool(existing["sdk_session_ready"])) else 0
            conn.execute(
                """
                UPDATE agent_threads
                SET updated_at = ?, turns_json = ?, sdk_session_ready = ?, reasoning_effort = ?
                WHERE id = ? AND scope = ?
                """,
                (now, json.dumps(turns, ensure_ascii=False), next_ready, reasoning_effort, thread_id, scope),
            )
        else:
            clean_title = (title or "新对话").strip()
            if len(clean_title) > 22:
                clean_title = clean_title[:22] + "…"
            conn.execute(
                """
                INSERT INTO agent_threads(
                    id, scope, portal, month, title, sdk_session_id, sdk_session_ready,
                    reasoning_effort, created_at, updated_at, turns_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    thread_id,
                    scope,
                    portal or "commission",
                    month,
                    clean_title,
                    sdk_session_id,
                    1 if sdk_session_ready else 0,
                    reasoning_effort,
                    now,
                    now,
                    json.dumps([turn_record], ensure_ascii=False),
                ),
            )
    saved = get_thread(thread_id, scope)
    assert saved is not None
    return saved


def attach_exported_doc_to_turn(scope: str, turn_id: str, exported_doc: dict[str, Any]) -> None:
    """将已导出的专题 Word 报告元数据写回持久化对话记录，刷新后仍可直接下载或预览。"""
    if not turn_id:
        return
    with get_conn() as conn:
        rows = conn.execute("SELECT id, turns_json FROM agent_threads WHERE scope = ?", (scope,)).fetchall()
        for row in rows:
            turns = json.loads(row["turns_json"] or "[]")
            changed = False
            for tr in turns:
                res = tr.get("result") or {}
                if tr.get("id") == turn_id or res.get("turn_id") == turn_id:
                    tr["exportedDoc"] = exported_doc
                    changed = True
            if changed:
                conn.execute(
                    "UPDATE agent_threads SET turns_json = ? WHERE id = ?",
                    (json.dumps(turns, ensure_ascii=False), row["id"]),
                )


def delete_thread(thread_id: str, scope: str) -> bool:
    """删除持久化对话线程并清理对应的 DeepSeek Harness 会话目录。"""
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM agent_threads WHERE id = ? AND scope = ?", (thread_id, scope))
        deleted = cur.rowcount > 0
    if deleted:
        try:
            sess_dir = thread_session_dir(thread_id)
            if sess_dir.exists():
                shutil.rmtree(sess_dir, ignore_errors=True)
        except ValueError:
            pass
    return deleted


PRESET_CACHE_VERSION = "v3"


def compute_data_fingerprint(scope: str, month: str) -> str:
    """基于实时数据库关键业务表状态与技能配置计算短指纹；任一数据或规则变动都会自动失效缓存。"""
    with get_conn() as conn:
        rules = conn.execute(
            "SELECT id, rule_code, enabled, severity, target_drug_keyword, target_diag_keyword, target_age_group, updated_at "
            "FROM provincial_audit_rules ORDER BY id"
        ).fetchall()
        try:
            syn_rules = conn.execute(
                "SELECT syndrome_code, enabled, red_yoy_pct, red_mom_pct, amber_yoy_pct, amber_mom_pct, "
                "sentinel_drugs_json, updated_at FROM syndrome_monitoring_rules ORDER BY syndrome_code"
            ).fetchall()
        except Exception:
            syn_rules = []
        shortage_stat = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(MAX(created_at), '') AS mc, "
            "COALESCE(MAX(resolved_at), '') AS mr, "
            "COALESCE(SUM(CASE WHEN status = '已满足' THEN 1 ELSE 0 END), 0) AS r "
            "FROM patient_shortage_requests"
        ).fetchone()
        surplus_stat = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(MAX(r_add_time), '') AS m, "
            "COALESCE(SUM(report_quantity), 0) AS q, "
            "COALESCE(SUM(CAST(state AS INTEGER)), 0) AS s "
            "FROM ygt_surplus_detail"
        ).fetchone()
        dispatch_stat = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(MAX(warehouse_time), '') AS m, "
            "COALESCE(SUM(in_quantity), 0) AS q, "
            "COALESCE(SUM(CAST(state AS INTEGER)), 0) AS s "
            "FROM ygt_dispatch_apply"
        ).fetchone()
        inv_stat = conn.execute(
            "SELECT COUNT(*) AS c, COALESCE(SUM(inventory_num), 0) AS s "
            "FROM his_hos_drug_inventory"
        ).fetchone()
        gov_stat = conn.execute(
            "SELECT COUNT(*) AS c, "
            "COALESCE(SUM(CASE WHEN governance_status = '待人工复核' THEN 1 ELSE 0 END), 0) AS p "
            "FROM catalog_governance_records"
        ).fetchone()
        skills = conn.execute(
            "SELECT skill_id, enabled, version, updated_at FROM ops_skills ORDER BY skill_id"
        ).fetchall()
        runtime = conn.execute(
            "SELECT key, value, updated_at FROM ops_runtime_config WHERE key != 'api_key' ORDER BY key"
        ).fetchall()

    payload = {
        "v": PRESET_CACHE_VERSION,
        "scope": scope,
        "month": month,
        "rules": [
            (
                r["id"],
                r["rule_code"],
                r["enabled"],
                r["severity"],
                r["target_drug_keyword"],
                r["target_diag_keyword"],
                r["target_age_group"],
                r["updated_at"],
            )
            for r in rules
        ],
        "syndrome_rules": [
            (
                sr["syndrome_code"],
                sr["enabled"],
                sr["red_yoy_pct"],
                sr["red_mom_pct"],
                sr["amber_yoy_pct"],
                sr["amber_mom_pct"],
                sr["sentinel_drugs_json"],
                sr["updated_at"],
            )
            for sr in syn_rules
        ],
        "shortage": dict(shortage_stat) if shortage_stat else {},
        "surplus": dict(surplus_stat) if surplus_stat else {},
        "dispatch": dict(dispatch_stat) if dispatch_stat else {},
        "inv": dict(inv_stat) if inv_stat else {},
        "gov": dict(gov_stat) if gov_stat else {},
        "skills": [(s["skill_id"], s["enabled"], s["version"], s["updated_at"]) for s in skills],
        "runtime": [(rt["key"], rt["value"], rt["updated_at"]) for rt in runtime],
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]


def make_preset_cache_key(
    *,
    scope: str,
    month: str,
    portal: str,
    skills: list[str] | tuple[str, ...],
    model: str,
    effort: str,
    question: str,
) -> str:
    norm_q = " ".join((question or "").strip().split())
    norm_skills = ",".join(sorted(s for s in skills if s))
    raw = f"{PRESET_CACHE_VERSION}|{scope}|{month}|{portal}|{norm_skills}|{model}|{effort}|{norm_q}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def get_preset_cache(cache_key: str, expected_fingerprint: str) -> dict[str, Any] | None:
    """读取并校验数据指纹匹配的预设问数缓存；若底层数据或规则已变更则视为未命中。"""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT data_fingerprint, response_json FROM agent_preset_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
    if not row or row["data_fingerprint"] != expected_fingerprint:
        return None
    try:
        data = json.loads(row["response_json"])
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or not data.get("answer"):
        return None
    return data


def save_preset_cache(
    cache_key: str,
    *,
    scope: str,
    month: str,
    skill_id: str,
    question: str,
    data_fingerprint: str,
    model: str,
    payload: dict[str, Any],
) -> None:
    """持久化真实大模型生成的单轮问数结果与数据指纹，供同口径演示秒级流式回放。"""
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    storable = {
        "skill": payload.get("skill") or skill_id,
        "skills": payload.get("skills") or ([skill_id] if skill_id else []),
        "answer": payload.get("answer") or "",
        "thinking_text": payload.get("thinking_text") or "",
        "tools_used": payload.get("tools_used") or [],
        "trace_steps": payload.get("trace_steps") or [],
        "monograph_citations": payload.get("monograph_citations") or [],
        "model": payload.get("model") or model,
        "reasoning_effort": payload.get("reasoning_effort") or "",
        "scope": scope,
        "scope_name": payload.get("scope_name") or "",
        "month": month,
        "can_export_brief": True,
    }
    with get_conn() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO agent_preset_cache(
                cache_key, scope, month, skill_id, question, data_fingerprint,
                model, response_json, created_at
            ) VALUES (?,?,?,?,?,?,?,?,?)
            """,
            (
                cache_key,
                scope,
                month,
                skill_id,
                question[:400],
                data_fingerprint,
                str(storable["model"]),
                json.dumps(storable, ensure_ascii=False),
                now,
            ),
        )


def export_topic_brief(
    *,
    scope: str,
    month: str,
    title: str,
    question: str,
    answer: str,
    tools_used: list[str],
    monograph_citations: list[dict[str, Any]],
    turn_id: str = "",
    report_style: str = "visual",
) -> dict[str, Any]:
    """将「药事智能体 DSH」单次专题对话一键导出为可清稿 Word 专报（支持 visual 可视化版 / gov_brief 政务通报精简版）。"""
    norm_style = "gov_brief" if str(report_style or "").strip().lower() == "gov_brief" else "visual"
    source_skill = ""
    source_skills: list[str] = []
    if turn_id:
        source, facts = read_answer(turn_id, scope, month)
        question, answer = source["question"], source["answer"]
        tools_used = source["tools_used"]
        monograph_citations = source["monograph_citations"]
        source_skill = str(source.get("skill") or "")
        source_skills = list(source.get("skills") or [])
    else:
        # 兼容手工输入的草稿，客户端自报的调用记录不能作为核查凭据。
        if len(question.strip()) < 2 or len(answer.strip()) < 10:
            raise ValueError("请填写完整的专题问题与正文。")
        facts = build_monthly_facts(scope, month)
        tools_used = []
        monograph_citations = []
    if conflicting_report_counts(answer, facts):
        raise ValueError("正文登记数与该机构、该月份的事实快照不一致。")
    job_id = f"TOPIC-{uuid4().hex[:10].upper()}"
    out_path = report_file_path(job_id)

    # 补充说明书核心摘录
    enriched_cites = []
    for c in monograph_citations[:6]:
        try:
            d = get_monograph_detail(c["std_drug_id"])
            fmap = {f["key"]: f["value"] for f in d["fields_37"]}
            excerpt = fmap.get("warnings") or fmap.get("indication") or fmap.get("storage") or ""
            enriched_cites.append(
                {
                    "drug": f"{d['master']['common_name']}（{d['master']['spec']}）",
                    "field": "警示语 / 适应症 / 贮藏",
                    "excerpt": f"{excerpt[:110]}（修订日期：{d['master']['amend_date']}）",
                }
            )
        except Exception:
            pass

    kpi = facts["shortage_kpi"]
    inv = facts["inventory_summary"]
    demand = facts["prescription_demand"]
    ms = facts.get("matching_summary", {})
    match_text = f"可撮合 {ms['match_count']} 组" if inv.get("snapshot_available") and ms.get("match_count") is not None else "本期缺少库存快照，无法计算可撮合数量"
    report_charts = (
        []
        if norm_style == "gov_brief"
        else build_report_charts(
            scope,
            month,
            skill=source_skill,
            skills=source_skills,
            tools_used=tools_used,
            question=question,
            facts=facts,
        )
    )
    base_title = title.strip() or f"{facts['scope_name']}药事数据分析报告"
    final_title = f"{base_title}（政务通报版）" if norm_style == "gov_brief" and "政务" not in base_title else base_title
    draft = {
        "title": final_title,
        "question": question,
        "answer": answer,
        "tools_used": tools_used,
        "report_style": norm_style,
        "report_charts": report_charts,
        "key_metrics": [
            {"label": "本期患者缺药登记", "value": f"{kpi['registered']} 笔（未满足 {kpi['pending']} 笔，儿童 {kpi['pediatric_requests']} 笔）", "source": "患者缺药闭环台账"},
            {"label": "库存高危 / 临期批次", "value": f"高危 {inv['high_risk_count']} 条 / 预警 {inv['medium_risk_count']} 条 / 临期 {inv['near_expiry_count']} 条", "source": "HIS库存 + 14天预测引擎"},
            {"label": "门急诊用药消耗与可撮合", "value": f"门急诊处方 {demand['total_pres_count']} 张（发药 {demand['total_disp_qty']} 包装），{match_text}", "source": "脱敏处方消耗 + 跨院余缺撮合"},
        ],
        "monograph_citations": enriched_cites,
        "recommendations": "请各相关医疗机构药剂科结合临床实际复核本报告涉及的备选品规、冷链与效期条件后，通过医共体余缺调度或采购流程执行。",
    }

    if not inv.get("snapshot_available", True):
        draft["key_metrics"][1]["value"] = "本期缺少库存快照"
    render_redhead_docx(out_path, facts, draft, template_type="plain_report")

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO reports(
                id, scope, template_type, month, title, created_at, status,
                facts_json, draft_json, docx_path, model, tools_used_json, verified_numbers,
                report_style, read_notified
            ) VALUES (?,?,?,?,?,?,'ready',?,?,?,?,?,0,?,0)
            """,
            (
                job_id,
                scope,
                "plain_report",
                month,
                draft["title"],
                datetime.now().astimezone().isoformat(timespec="seconds"),
                json.dumps(facts, ensure_ascii=False),
                json.dumps(draft, ensure_ascii=False),
                str(out_path),
                str(get_effective_llm_settings()["model"]),
                json.dumps(draft["tools_used"], ensure_ascii=False),
                norm_style,
            ),
        )
    return {
        "id": job_id,
        "title": draft["title"],
        "status": "ready",
        "report_style": norm_style,
        "chart_count": len(report_charts),
        "download_url": f"/api/reports/{job_id}/word",
    }


def get_batch_job_status(scope: str) -> dict[str, Any]:
    """返回夜间离线预聚合引擎状态及当前权限范围内的后台异步报告任务提醒。"""
    with get_conn() as conn:
        pres_cnt = int(conn.execute("SELECT COUNT(*) FROM outp_pres_detail_clean").fetchone()[0])
        mon_cnt = int(conn.execute("SELECT COUNT(*) FROM monitored_audit_prescriptions").fetchone()[0])
        dlv_cnt = int(conn.execute("SELECT COUNT(*) FROM drug_delivery_orders").fetchone()[0])
        recent_jobs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, scope, template_type, month, title, created_at, status,
                       COALESCE(report_style, 'visual') AS report_style,
                       COALESCE(read_notified, 0) AS read_notified, error
                FROM reports
                WHERE scope = ? OR ? = 'hubei'
                ORDER BY created_at DESC
                LIMIT 12
                """,
                (scope, scope),
            ).fetchall()
        ]
    running_cnt = sum(1 for j in recent_jobs if j["status"] in ("queued", "running"))
    unread_ready = [j for j in recent_jobs if j["status"] == "ready" and not int(j.get("read_notified") or 0)]
    return {
        "offline_warehouse": {
            "mode": "T+1 夜间离线预聚合（每日 02:00 自动跑批）",
            "last_run_at": f"{datetime.now().strftime('%Y-%m-%d')} 02:00:18",
            "status": "已就绪",
            "indexed_prescriptions": pres_cnt + mon_cnt,
            "indexed_delivery_orders": dlv_cnt,
            "deployment_note": "卫生专网内网运行 · 算力与模型对接湖北省数据集团 · 大规模原始明细不直传大模型，仅查预聚合汇总指标。",
        },
        "running_count": running_cnt,
        "unread_ready_count": len(unread_ready),
        "recent_jobs": recent_jobs,
    }


def ack_report_notification(job_id: str, scope: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE reports SET read_notified = 1 WHERE id = ? AND (scope = ? OR ? = 'hubei')",
            (job_id, scope, scope),
        )
        return cur.rowcount > 0


def list_reports(scope: str) -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, scope, template_type, month, title, created_at, status, error,
                   model, tools_used_json, verified_numbers
            FROM reports
            WHERE scope = ?
            ORDER BY created_at DESC, rowid DESC
            """,
            (scope,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["tools_used"] = json.loads(d.pop("tools_used_json") or "[]")
        out.append(d)
    return out


def get_report(job_id: str, scope: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        r = conn.execute("SELECT r.*, f.focus FROM reports r LEFT JOIN monthly_report_focus f ON f.report_id=r.id WHERE r.id=? AND scope=?", (job_id, scope)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["facts"] = json.loads(d.pop("facts_json"))
    d["draft"] = json.loads(d.pop("draft_json")) if d.get("draft_json") else None
    d["tools_used"] = json.loads(d.pop("tools_used_json") or "[]")
    if d.get("status") == "ready" and d.get("template_type") in ("provincial_monthly", "hospital_monthly"):
        try:
            d["report_charts"] = build_report_charts(
                scope,
                str(d.get("month") or DEFAULT_MONTH),
                skill="monthly-redhead-report",
                tools_used=d["tools_used"],
                facts=d["facts"],
            )
        except Exception:
            d["report_charts"] = []
    return d


SAMPLE_FILES = (
    "01_湖北省试点医共体_2026年11月红头月报.docx",
    "02_鹤峰中心医院_2026年11月缺药与备药月报.docx",
    "03_湖北省试点医共体_儿科呼吸道用药专题研判简报.docx",
)
SAMPLE_MANIFEST = "样稿快照.json"
SAMPLE_ARCHIVE = "历史快照"


def pediatric_trend_text(trend: list[dict], month: str) -> str:
    rows = sorted((r for r in trend if r["month"] <= month), key=lambda r: r["month"])
    if not rows or rows[-1]["month"] != month:
        return f"{month} 缺少儿童门急诊处方数据。"
    current = rows[-1]
    if len(rows) == 1:
        return f"{month} 儿童门急诊处方 {current['pediatric_pres_count']} 张，发药 {current['pediatric_disp_qty']:g} 包装，没有更早期间可供比较。"
    first = rows[0]
    parts = []
    for key, label, unit in (("pediatric_pres_count", "儿童门急诊处方", "张"), ("pediatric_disp_qty", "发药量", "包装")):
        before, after = first[key], current[key]
        change = "持平" if before == after else "基期为零，无法计算增幅"
        if before and before != after:
            direction = "增长" if after > before else "下降"
            change = f"{direction} {abs(after - before) / before * 100:.1f}%"
        parts.append(f"{label}从 {before:g} {unit}变为 {after:g} {unit}，{change}")
    return f"{first['month']} 至 {month}，" + "。".join(parts) + "。"


@contextmanager
def sample_lock(*, shared: bool = False):
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    fd = os.open(SAMPLES_DIR, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_SH if shared else fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _sample_hashes(directory: Path) -> dict[str, str]:
    return {name: hashlib.sha256((directory / name).read_bytes()).hexdigest()
            for name in SAMPLE_FILES if (directory / name).is_file()}


def sample_history() -> dict[str, Path]:
    """索引随版本归档的文件及本机历史。调用方在样稿锁内读取。"""
    snapshots = {}
    packaged = PACKAGED_SAMPLES_DIR / SAMPLE_MANIFEST
    if packaged.is_file() and PACKAGED_SAMPLES_DIR != SAMPLES_DIR:
        snapshots[json.loads(packaged.read_text())["snapshot_id"]] = PACKAGED_SAMPLES_DIR
    for root in dict.fromkeys((PACKAGED_SAMPLES_DIR, SAMPLES_DIR)):
        for path in sorted((root / SAMPLE_ARCHIVE).glob(f"*/{SAMPLE_MANIFEST}")):
            snapshots[path.parent.name] = path.parent
    return snapshots


def generate_takeaway_samples(*, force: bool = True) -> list[str]:
    """按事实和模板标识复用样稿。替换当前稿前，逐字节归档已有文件。"""
    prov = build_monthly_facts(PROVINCE_SCOPE, DEFAULT_MONTH)
    hospital = build_monthly_facts("hf_lead", DEFAULT_MONTH)
    snapshot = {"template_version": 3, "as_of": prov["as_of"], "facts": [prov, hospital]}
    digest = hashlib.sha256(json.dumps(snapshot, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    snapshot_id = digest[:16]
    with sample_lock():
        manifest_path = SAMPLES_DIR / SAMPLE_MANIFEST
        previous = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
        existing = _sample_hashes(SAMPLES_DIR)
        verified = previous.get("files") == existing and len(existing) == len(SAMPLE_FILES)
        paths = [str(SAMPLES_DIR / name) for name in SAMPLE_FILES]
        if verified and previous.get("snapshot_id") == snapshot_id:
            return paths
        with TemporaryDirectory(prefix=".samples-", dir=SAMPLES_DIR) as temp:
            stage = Path(temp)
            known_dir = sample_history().get(snapshot_id)
            if known_dir:
                known = json.loads((known_dir / SAMPLE_MANIFEST).read_text())
                if known.get("snapshot_id") != snapshot_id or known["files"] != _sample_hashes(known_dir) or set(known["files"]) != set(SAMPLE_FILES):
                    raise ValueError("已归档的数据快照未通过校验。")
                for name in SAMPLE_FILES:
                    shutil.copy2(known_dir / name, stage / name)
            else:
                _render_takeaway_samples(stage, prov, hospital, snapshot_id)
            new_manifest = dict(snapshot, snapshot_id=snapshot_id, files=_sample_hashes(stage))
            if existing and existing != new_manifest["files"]:
                archive_id = previous["snapshot_id"] if verified else "legacy-" + hashlib.sha256(json.dumps(existing, sort_keys=True).encode()).hexdigest()[:16]
                archive = SAMPLES_DIR / SAMPLE_ARCHIVE / archive_id
                archive.mkdir(parents=True, exist_ok=True)
                for name, checksum in existing.items():
                    target = archive / name
                    if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() != checksum:
                        raise ValueError("历史样稿校验失败，已保留当前文件。")
                    if not target.exists():
                        shutil.copy2(SAMPLES_DIR / name, target)
                if not (archive / SAMPLE_MANIFEST).exists():
                    history = previous if verified else {"snapshot_id": archive_id, "source": "旧版原稿，未记录生成数据库快照。标识按原文件内容计算。", "files": existing}
                    record = stage / "history.json"
                    record.write_text(json.dumps(history, ensure_ascii=False, indent=2))
                    record.replace(archive / SAMPLE_MANIFEST)
            (stage / SAMPLE_MANIFEST).write_text(json.dumps(new_manifest, ensure_ascii=False, indent=2))
            for name in (*SAMPLE_FILES, SAMPLE_MANIFEST):
                (stage / name).replace(SAMPLES_DIR / name)
        return paths


def _render_takeaway_samples(directory: Path, prov_facts: dict, hf_facts: dict, snapshot_id: str) -> None:
    pk = prov_facts["shortage_kpi"]
    pi = prov_facts["inventory_summary"]
    prov_org_names = "、".join(c["hospital"] for c in prov_facts.get("coverage", []))
    prov_draft = {
        "overview": f"2026年11月1日至11月28日，本次纳入试点监测的{prov_facts['hospital_count']}家医疗机构（{prov_org_names}）共新增患者缺药登记{pk['registered']}笔，涉及{pk['varieties']}个标准品规；截至11月28日已满足{pk['resolved']}笔，满足率{pk['resolve_rate']}%，未满足{pk['pending']}笔。其中儿童用药需求{pk['pediatric_requests']}笔、老年用药需求{pk['elderly_requests']}笔，缺药压力集中于儿童退热与呼吸品种。",
        "disease_population_analysis": "结合脱敏门急诊处方消耗数据，11月急性上呼吸道感染、肺炎支原体肺炎及支气管哮喘相关处方量较9月显著抬升，带动全身用抗感染药、解热镇痛与呼吸系统用药需求走高。统计按AI数智人药师单归属治疗大类汇总，不重复累加；处方诊断变化仅反映门急诊用药需求结构，不等同于区域疾病发病率。",
        "forecast_and_matching": f"融合近14天门急诊处方趋势与患者未满足缺药修正，试点机构共有断货高危品规{pi['high_risk_count']}条、库存预警{pi['medium_risk_count']}条、临期批次{pi['near_expiry_count']}条。容美镇中心卫生院布洛芬混悬液、鹤峰中心医院孟鲁司特钠咀嚼片及隽水镇社区卫生服务中心盐酸二甲双胍片处于断货高危，建议优先通过医共体内及跨医共体余缺撮合调剂；预混胰岛素调剂须全程核查2-8℃冷链温控记录，二甲双胍不同规格及缓释片须严守剂型与换算红线。",
        "followup_actions": "依托药品说明书与DDI库核查要点，各院启用缺药备选目录时须严防布洛芬混悬液备选（对乙酰氨基酚混悬液）与含对乙酰氨基酚复方感冒药重复用药，支原体肺炎不得以头孢克肟替代阿奇霉素，二甲双胍不同规格与缓释片须由医师重开处方。建议鹤峰与通城两地医共体牵头院本周内完成高危儿科药与胰岛素冷链调剂复核。",
    }
    p1 = directory / SAMPLE_FILES[0]
    render_redhead_docx(p1, prov_facts, prov_draft, template_type="provincial_monthly", snapshot_id=snapshot_id)

    # 2. 鹤峰中心医院 2026年11月缺药与备药月报
    hk = hf_facts["shortage_kpi"]
    hf_draft = {
        "overview": f"2026年11月1日至11月28日，鹤峰中心医院共受理患者缺药登记{hk['registered']}笔，涉及{hk['varieties']}个标准品规，截至11月28日已满足{hk['resolved']}笔，未满足{hk['pending']}笔，其中儿童患者登记占主导。本院缺药闭环与医共体余缺报缺独立建账，避免重复统计。",
        "disease_population_analysis": "本月脱敏门急诊处方消耗数据显示，儿科急性上呼吸道感染、肺炎支原体肺炎及支气管哮喘相关处方需求较9月持续攀升，导致布洛芬混悬液、孟鲁司特钠咀嚼片及阿奇霉素干混悬剂周转明显加快。",
        "forecast_and_matching": "预测引擎显示本院孟鲁司特钠咀嚼片已零库存、布洛芬混悬液预计可撑不足1天，须优先落实已发起的跨院调拨及紧急补货；同时本院预混30R胰岛素存在近效期余量，可在核验2-8℃冷链条件下定向调剂支援容美镇中心卫生院。",
        "followup_actions": "建议药剂科48小时内逐笔核实待处理的儿科缺药登记，跟踪通城县人民医院调出的30盒孟鲁司特钠咀嚼片在途入库进度；对布洛芬混悬液紧缺期间经医师评估改用对乙酰氨基酚混悬液的患儿，须依据药品说明书与DDI库在发药环节严防与小儿氨酚黄那敏颗粒重复用药，并按未来14天建议备药量完成儿科退热与抗支原体品种补货复核。",
    }
    p2 = directory / SAMPLE_FILES[1]
    render_redhead_docx(p2, hf_facts, hf_draft, template_type="hospital_monthly", snapshot_id=snapshot_id)

    # 3. 专题研判简报（儿科呼吸道用药供需风险专题）
    topic_draft = {
        "title": "2026年11月试点医共体儿科呼吸道与退热用药供需风险专题研判简报",
        "question": "分析 11 月试点医共体儿科呼吸道与退热用药的缺药、处方趋势及安全备选建议",
        "answer": (
            f"一、需求变化。{pediatric_trend_text(prov_facts['monthly_pres_trend'], prov_facts['month'])}本期儿童缺药登记 {pk['pediatric_requests']} 笔。\n"
            "二、断货与撮合研判：容美镇中心卫生院布洛芬混悬液与鹤峰中心医院孟鲁司特钠咀嚼片已零库存，鹤峰中心医院布洛芬混悬液预计可撑不足1天；通城县人民医院现存上述两品规近效期余量，建议优先启动跨院协调调剂。\n"
            "三、临床备选与安全红线：布洛芬混悬液紧张时，经医师评估可参考院内库存充足的对乙酰氨基酚口服混悬液，但须严防与小儿氨酚黄那敏颗粒构成对乙酰氨基酚重复用药（DDI禁用级）；阿奇霉素干混悬剂用于支原体肺炎时，不可由头孢克肟颗粒直接替代（说明书明确对支原体无效）。"
        ),
        "tools_used": [
            "query_supply_shortage",
            "query_inventory_forecast",
            "query_prescription_demand",
            "lookup_drug_monograph",
            "render_redhead_docx",
        ],
        "key_metrics": [
            {"label": "11月儿童患者缺药登记", "value": f"{pk['pediatric_requests']} 笔（占本期全部 {pk['registered']} 笔核心比重）", "source": "患者缺药闭环台账"},
            {"label": "头号断货高危品规", "value": "布洛芬混悬液（容美零库存/鹤峰不足1天）、孟鲁司特钠咀嚼片（鹤峰零库存）", "source": "14天预测引擎"},
            {"label": "可跨院撮合近效期余量", "value": "通城县人民医院布洛芬混悬液 118 瓶、孟鲁司特钠 94 盒（均剩余约80天效期）", "source": "跨院余缺撮合"},
        ],
        "monograph_citations": [
            {"drug": "布洛芬混悬液（100mL:2g）", "field": "儿童用药 / 警示语", "excerpt": "适用于1-12岁儿童按体重5-10mg/kg给药；避免与其他解热镇痛药同服，脱水儿童慎用（修订 2024-09-12）。"},
            {"drug": "对乙酰氨基酚口服混悬液（100mL:3.2g）", "field": "警示语 / 药物相互作用", "excerpt": "严禁与氨酚黄那敏等含对乙酰氨基酚复方感冒药同服，以防重复用药致急性肝损伤（修订 2024-07-20）。"},
            {"drug": "头孢克肟颗粒（50mg）", "field": "适应症 / 警示语", "excerpt": "对肺炎支原体无效！不可直接替代阿奇霉素用于支原体肺炎（修订 2024-05-14）。"},
        ],
        "recommendations": "1. 优先落实通城县人民医院向鹤峰县医共体调剂孟鲁司特钠咀嚼片与布洛芬混悬液，加快临期余量周转；2. 医院药房启用备选目录参考卡时须由医师重新开具处方并经药师双核对；3. 发药交代与备选核查同步严防儿科复方感冒药与退热药重复用药。",
    }
    p3 = directory / SAMPLE_FILES[2]
    render_redhead_docx(p3, prov_facts, topic_draft, template_type="topic_brief", snapshot_id=snapshot_id)
