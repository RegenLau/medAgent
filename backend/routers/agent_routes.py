"""数字药政智能体与运营治理路由模块：SSE 流式问数、附件解析、红头报告、样稿与运营后台接口。"""

from __future__ import annotations

import asyncio
import inspect
import json
import queue
import re
import secrets
import sys
import threading
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, SecretStr
from sse_starlette.sse import EventSourceResponse

from .. import (
    analytics,
    charts,
    dsh_agent,
    office_service,
    ops_service,
    province_macro_service,
    report_service,
    rule_import_service,
)
from ..config import DEFAULT_MONTH, MONTHS, PROVINCE_SCOPE, VALID_REASONING_EFFORTS, verify_admin_credentials
from ..db import get_conn
from ..seed_data import seed_all
from ..service_common import (
    ACTIVE_CHATS,
    ADMIN_AUTH_COOKIE,
    COOKIE_NAME,
    DEMO_LOCK,
    _portal_for_scope,
    _sign,
    current_actor_ctx,
    current_admin_login,
    issue_admin_token,
    overview_actor,
    require_admin_auth,
    require_permission,
    staff_scope,
)

agent_router = APIRouter()


class AdminLoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: SecretStr


class AdminAccountCreate(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    display_name: str = Field(min_length=2, max_length=40)
    role_id: str
    scope_id: str
    phone: str = Field(default="", max_length=30)


class AdminAccountUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=40)
    role_id: str | None = None
    scope_id: str | None = None
    phone: str | None = Field(default=None, max_length=30)
    status: Literal["active", "disabled"] | None = None


class AdminRoleUpdate(BaseModel):
    role_name: str | None = Field(default=None, min_length=2, max_length=30)
    description: str | None = Field(default=None, max_length=200)
    permissions: list[str]


class AdminOrgUpdate(BaseModel):
    leader: str = Field(default="", max_length=30)
    phone: str = Field(default="", max_length=30)
    status: Literal["0", "1"] = "0"


class AdminSkillCreate(BaseModel):
    skill_id: str = Field(min_length=2, max_length=39)
    name: str = Field(min_length=2, max_length=30)
    category: Literal["chat", "report"] = "chat"
    description: str = Field(default="", max_length=240)
    prompt_template: str = Field(default="", max_length=400)
    instruction_md: str = Field(min_length=10, max_length=8000)
    allowed_portals: list[str] = Field(default_factory=lambda: ["commission", "hospital"])
    allowed_tools: list[str] = Field(default_factory=lambda: ["query_supply_shortage"])
    required_tool: str = ""
    enabled: bool = True


class AdminSkillUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=30)
    description: str | None = Field(default=None, max_length=240)
    prompt_template: str | None = Field(default=None, max_length=400)
    instruction_md: str | None = Field(default=None, min_length=10, max_length=8000)
    allowed_portals: list[str] | None = None
    allowed_tools: list[str] | None = None
    required_tool: str | None = None
    enabled: bool | None = None


class AdminRuntimeUpdate(BaseModel):
    base_url: str = Field(default="", max_length=200)
    model: str = Field(default="", max_length=80)
    reasoning_effort: str | None = Field(default=None, max_length=20)
    request_timeout_seconds: int = Field(default=90, ge=15, le=300)
    number_whitelist_enabled: bool = True


class AdminRuntimeSecretUpdate(BaseModel):
    # 由业务层校验长度与字符，避免 Pydantic 422 错误响应回显原始密钥
    api_key: str = ""


class MonthlyReportCreate(BaseModel):
    focus: str = Field(default="", max_length=600)
    scope: str | None = None
    month: str = DEFAULT_MONTH
    template_type: Literal["provincial_monthly", "hospital_monthly"] = "provincial_monthly"


class AgentChatRequest(BaseModel):
    thread_id: str = Field(default="", max_length=64)
    portal: str = Field(default="", max_length=20)
    previous_turn_id: str = ""
    scope: str | None = None
    month: str = DEFAULT_MONTH
    skill_hint: str = "adhoc-topic-report"
    skill_hints: list[str] = Field(default_factory=list)
    model: str | None = Field(default=None, max_length=80)
    reasoning_effort: str | None = Field(default=None, max_length=20)
    attachment_ids: list[str] = Field(default_factory=list)
    question: str = Field(default="", max_length=2000)
    bypass_cache: bool = False


class AgentThreadTurnSync(BaseModel):
    thread_id: str = Field(min_length=2, max_length=64)
    scope: str | None = None
    portal: str = Field(default="commission", max_length=20)
    month: str = DEFAULT_MONTH
    title: str = Field(default="", max_length=120)
    turn: dict[str, Any]


class TopicExportRequest(BaseModel):
    turn_id: str = ""
    scope: str | None = None
    month: str = DEFAULT_MONTH
    title: str = Field(default="", max_length=120)
    question: str = Field(default="", max_length=600)
    answer: str = Field(default="", max_length=8000)
    tools_used: list[str] = Field(default_factory=list)
    monograph_citations: list[dict[str, Any]] = Field(default_factory=list)
    report_style: Literal["visual", "gov_brief"] = "visual"


class DeliveryDispatchCreate(BaseModel):
    scope: str | None = None
    period_label: str = Field(default="2026-Q4", max_length=32)
    recipient_dept: str = Field(min_length=2, max_length=80)
    recipient_email: str = Field(min_length=5, max_length=120)
    format_type: Literal["pdf", "docx"] = "pdf"
    schedule_mode: Literal["manual", "quarterly_auto"] = "manual"
    report_title: str = Field(default="", max_length=120)
    note: str = Field(default="", max_length=240)


class AuditRulesImportCommit(BaseModel):
    source_name: str = Field(default="审方规则文件导入", max_length=120)
    rows: list[dict[str, Any]] = Field(default_factory=list)


def _resolve_chat_runner():
    # 兼容测试对 backend.main.run_workbuddy_chat 的 monkeypatch
    main_mod = sys.modules.get("backend.main")
    if main_mod is not None and hasattr(main_mod, "run_workbuddy_chat"):
        return main_mod.run_workbuddy_chat
    return dsh_agent.run_workbuddy_chat


@agent_router.post("/api/demo/reset")
def reset_demo(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    actor = str(actor_ctx["scope"])
    if actor != PROVINCE_SCOPE:
        raise HTTPException(403, "请在省级演示管理入口复位。")
    require_permission(
        actor_ctx,
        "manage_accounts",
        category="system",
        action="复位演示数据",
        target="全库演示数据",
    )
    with DEMO_LOCK:
        with get_conn() as conn:
            busy = conn.execute("SELECT 1 FROM reports WHERE status IN ('queued','running') LIMIT 1").fetchone()
        if ACTIVE_CHATS or busy:
            raise HTTPException(409, "仍有任务正在生成，请在完成后复位。")
        counts = seed_all(force_reset=True)
        samples = report_service.generate_takeaway_samples(force=False)
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="system",
            action="复位演示数据",
            target="全库演示与运营初始数据",
            result="success",
            detail={"sample_count": len(samples)},
        )
    return {"ok": True, "counts": counts, "sample_count": len(samples)}


# ---------------- 卫健委监管数据接口（配送履约考核 + 说明书分类用量同环比异动） ----------------


@agent_router.get("/api/delivery-performance")
def delivery_performance(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    company: str = "",
    period: Literal["month", "quarter"] = "month",
    actor: str = Depends(overview_actor),
):
    """查询权限范围内配送企业完成率、配送时效、市州/区县横纵向对比与超期缺配清单（支持月度/季度）。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.get_delivery_performance(target_scope, month=month, company=company, period=period)


@agent_router.get("/api/delivery-performance/dispatches")
def list_delivery_dispatches(
    scope: str | None = None,
    actor: str = Depends(overview_actor),
):
    """查询配送企业监管通报邮件推送记录与默认协同接收单位。"""
    target_scope = staff_scope(actor, scope)
    return province_macro_service.list_delivery_dispatches(target_scope)


@agent_router.post("/api/delivery-performance/dispatch", status_code=201)
def create_delivery_dispatch(
    body: DeliveryDispatchCreate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """向医保、药监等协同监管部门发送配送企业季度/月度监管通报（或开启自动推送配置）。"""
    target_scope = staff_scope(overview_actor(actor_ctx), body.scope)
    require_permission(
        actor_ctx,
        "generate_report",
        category="report",
        action="推送配送企业监管通报",
        target=body.recipient_dept,
    )
    try:
        item = province_macro_service.create_delivery_dispatch(
            scope=target_scope,
            period_label=body.period_label,
            recipient_dept=body.recipient_dept,
            recipient_email=body.recipient_email,
            format_type=body.format_type,
            schedule_mode=body.schedule_mode,
            report_title=body.report_title,
            note=body.note,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.get("/api/shortage-reserve-warning")
def shortage_reserve_warning(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    watch_category: str = "",
    level: Literal["province", "city", "county"] = "county",
    actor: str = Depends(overview_actor),
):
    """易短缺、急抢救与季节性重点药品的省—市州—区县宏观大盘储备预警。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return province_macro_service.get_shortage_reserve_warning(
        target_scope,
        month=month,
        watch_category=watch_category,
        level=level,
    )


class ProvincialRuleCreate(BaseModel):
    rule_name: str = Field(min_length=2, max_length=80)
    category: str = Field(default="适应症", max_length=30)
    severity: Literal["禁用", "重度", "警示", ""] = ""
    popup_type: Literal["拦截", "拦截/警示", "警示", ""] = ""
    drug_generic_name: str = Field(default="", max_length=40)
    target_drug_keyword: str = Field(default="", max_length=40)
    target_diag_keyword: str = Field(default="", max_length=40)
    target_age_group: str = Field(default="", max_length=10)
    condition_desc: str = Field(min_length=4, max_length=4000)
    action_advice: str = Field(default="", max_length=1000)
    reference_basis: str = Field(default="说明书", max_length=1000)


class ProvincialRuleUpdate(BaseModel):
    enabled: bool | None = None
    rule_name: str | None = Field(default=None, min_length=2, max_length=80)
    category: str | None = Field(default=None, max_length=30)
    severity: Literal["禁用", "重度", "警示"] | None = None
    popup_type: Literal["拦截", "拦截/警示", "警示"] | None = None
    drug_generic_name: str | None = Field(default=None, max_length=40)
    target_drug_keyword: str | None = Field(default=None, max_length=40)
    target_diag_keyword: str | None = Field(default=None, max_length=40)
    target_age_group: str | None = Field(default=None, max_length=10)
    condition_desc: str | None = Field(default=None, min_length=4, max_length=4000)
    action_advice: str | None = Field(default=None, max_length=1000)
    reference_basis: str | None = Field(default=None, max_length=1000)


class SyndromeRuleUpdate(BaseModel):
    enabled: bool | None = None
    red_yoy_pct: float | None = Field(default=None, ge=0.0, le=500.0)
    red_mom_pct: float | None = Field(default=None, ge=0.0, le=500.0)
    amber_yoy_pct: float | None = Field(default=None, ge=0.0, le=500.0)
    amber_mom_pct: float | None = Field(default=None, ge=0.0, le=500.0)
    sentinel_drugs: list[str] | None = None
    clinical_signal_note: str | None = Field(default=None, max_length=400)
    response_advice: str | None = Field(default=None, max_length=400)


@agent_router.get("/api/usage-anomaly")
def usage_anomaly(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    category: str = "",
    actor: str = Depends(overview_actor),
):
    """查询按药品说明书药理分类汇总的当月用量同比/环比异动监测与下月趋势预测。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.get_usage_anomaly_analysis(target_scope, month=month, category=category)


@agent_router.get("/api/catalog-governance")
def catalog_governance(
    scope: str | None = None,
    issue_filter: str = "",
    actor: str = Depends(overview_actor),
):
    """数据治理 1.1：查询医疗机构原始药品目录经 AI 数字人知识库清洗与标注进展。"""
    target_scope = staff_scope(actor, scope)
    return analytics.get_catalog_governance(target_scope, issue_filter=issue_filter)


@agent_router.get("/api/prescription-audit")
def prescription_audit_sample(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    rule_id: str = "",
    actor: str = Depends(overview_actor),
):
    """智能体 2.1 + 2.2：按药品说明书与省级自定义规则库双轨抽查处方并探查基层审方规则问题。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.get_prescription_audit_sample(target_scope, month=month, rule_id=rule_id)


@agent_router.get("/api/prescription-audit/prescriptions")
def list_audit_prescriptions(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    hospital: str = "",
    track: str = "all",
    query: str = "",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=5, le=100),
    actor: str = Depends(overview_actor),
):
    """分页查询本期全部抽查处方（含合理与问题处方完整核查详情）。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.list_audit_prescriptions(
        target_scope,
        month=month,
        hospital=hospital,
        track=track,
        query=query,
        page=page,
        page_size=page_size,
    )


@agent_router.get("/api/audit-rules")
def list_audit_rules(
    batch: str = "",
    drug: str = "",
    category: str = "",
    popup_type: str = "",
    actor: str = Depends(overview_actor),
):
    """读取湖北省卫健委自定义处方审核规则库（支持按批次、药品、规则类型、弹框类型筛选）。"""
    from ..hubei_audit_rules_batch1 import BATCH1_DOC_META, OFFICIAL_POPUP_TYPES, OFFICIAL_RULE_TYPES

    return {
        "doc_meta": BATCH1_DOC_META,
        "rule_types": list(OFFICIAL_RULE_TYPES),
        "popup_types": list(OFFICIAL_POPUP_TYPES),
        "items": analytics.list_provincial_audit_rules(
            only_enabled=False,
            batch=batch,
            drug_keyword=drug,
            category=category,
            popup_type=popup_type,
        ),
    }


@agent_router.get("/api/audit-rules/import/sample")
def download_audit_rules_import_sample(actor: str = Depends(overview_actor)):
    """下载湖北省第二批自定义审方规则导入示例 CSV（含新增与修订条目）。"""
    _ = actor
    data = rule_import_service.build_sample_csv_bytes()
    return Response(
        content=data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="hubei_audit_rules_batch2_sample.csv"'},
    )


@agent_router.post("/api/audit-rules/import/preview")
async def preview_audit_rules_import(
    file: UploadFile | None = File(default=None),
    use_demo_sample: bool = Form(default=False),
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """解析上传的 Excel/Word/CSV 审方规则文件（或载入第二批演示样例），自动比对新增与更新差异。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="解析预览审方规则文件",
        target=file.filename if file else "demo_batch2",
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可批量导入省级审方规则库。")
    try:
        if use_demo_sample or file is None:
            return rule_import_service.preview_audit_rules_import(
                rule_import_service.BATCH2_DEMO_ROWS,
                source_name="湖北省自定义审方规则（第二批演示样例）.xlsx",
            )
        raw = await file.read()
        if len(raw) > 10 * 1024 * 1024:
            raise HTTPException(413, "规则文件不能超过 10MB。")
        parsed = rule_import_service.parse_rules_upload(file.filename or "rules.xlsx", raw)
        return rule_import_service.preview_audit_rules_import(parsed, source_name=file.filename or "上传规则文件")
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@agent_router.post("/api/audit-rules/import/commit", status_code=201)
def commit_audit_rules_import(
    body: AuditRulesImportCommit,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """确认批量写入审方规则文件的新增与更新项，立即生效并参与处方抽查重算。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="批量导入审方规则文件",
        target=body.source_name,
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可批量导入省级审方规则库。")
    if not body.rows:
        raise HTTPException(422, "没有可导入的规则条目。")
    result = rule_import_service.commit_audit_rules_import(
        body.rows,
        source_name=body.source_name,
        actor_ctx=actor_ctx,
    )
    return result


@agent_router.post("/api/audit-rules", status_code=201)
def create_audit_rule(
    body: ProvincialRuleCreate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """现场新增一条省级自定义处方审核规则并立即生效（仅省级卫健委视角可维护）。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="新增省级自定义审核规则",
        target=body.rule_name,
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可新增省级自定义审核规则。")
    try:
        item = analytics.create_provincial_audit_rule(
            rule_name=body.rule_name,
            category=body.category,
            severity=body.severity,
            popup_type=body.popup_type,
            drug_generic_name=body.drug_generic_name,
            target_drug_keyword=body.target_drug_keyword,
            target_diag_keyword=body.target_diag_keyword,
            target_age_group=body.target_age_group,
            condition_desc=body.condition_desc,
            action_advice=body.action_advice,
            reference_basis=body.reference_basis,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.patch("/api/audit-rules/{rule_id}")
def update_audit_rule(
    rule_id: str,
    body: ProvincialRuleUpdate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """编辑或实时启用/暂停省级处方审核规则（仅省级卫健委视角可维护）。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="维护省级自定义审核规则",
        target=rule_id,
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可编辑或启停省级审核规则。")
    try:
        item = analytics.update_provincial_audit_rule(
            rule_id,
            enabled=body.enabled,
            rule_name=body.rule_name,
            category=body.category,
            severity=body.severity,
            popup_type=body.popup_type,
            drug_generic_name=body.drug_generic_name,
            target_drug_keyword=body.target_drug_keyword,
            target_diag_keyword=body.target_diag_keyword,
            target_age_group=body.target_age_group,
            condition_desc=body.condition_desc,
            action_advice=body.action_advice,
            reference_basis=body.reference_basis,
            actor_ctx=actor_ctx,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.delete("/api/audit-rules/{rule_id}")
def delete_audit_rule(
    rule_id: str,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """删除省级自定义审核规则（省预置规则不可删除，仅支持编辑与暂停/启用）。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="删除省级自定义审核规则",
        target=rule_id,
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可删除自定义审核规则。")
    try:
        item = analytics.delete_provincial_audit_rule(rule_id, actor_ctx=actor_ctx)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    return {"ok": True, "item": item}


@agent_router.get("/api/syndrome-warning")
def syndrome_warning(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(overview_actor),
):
    """药政管理 2.3.1：公卫五大症候群药品异动预警与疾病趋势研判。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.get_syndrome_warning(target_scope, month=month)


@agent_router.get("/api/syndrome-drug-detail")
def syndrome_drug_detail(
    std_drug_id: str,
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(overview_actor),
):
    """药政管理 2.3.1：单个重点适应症/哨点药品整体监测数据（趋势、分院用量库存与诊断分布）。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    try:
        return analytics.get_syndrome_drug_detail(std_drug_id, target_scope, month=month)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None


@agent_router.get("/api/syndrome-rules")
def list_syndrome_rules(actor: str = Depends(overview_actor)):
    """读取五大症候群监测预警规则配置。"""
    return {"items": analytics.list_syndrome_monitoring_rules()}


@agent_router.post("/api/syndrome-rules/reset")
def reset_syndrome_rules(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    """恢复湖北省五大症候群默认监测预警规则（仅省级卫健委视角可维护）。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="恢复五大症候群默认监测规则",
        target="syndrome_monitoring_rules",
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可恢复默认监测规则。")
    return {"items": analytics.reset_syndrome_monitoring_rules(actor_ctx=actor_ctx)}


@agent_router.patch("/api/syndrome-rules/{syndrome_code}")
def update_syndrome_rule(
    syndrome_code: str,
    body: SyndromeRuleUpdate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """调整指定症候群的预警阈值、哨点药品与监测状态（仅省级卫健委视角可维护）。"""
    require_permission(
        actor_ctx,
        "use_agent",
        category="rule",
        action="调整症候群监测预警规则",
        target=syndrome_code,
    )
    if actor_ctx.get("scope") != PROVINCE_SCOPE and actor_ctx.get("portal_type") != "admin":
        raise HTTPException(403, "仅省级卫健委药政处视角可调整症候群监测规则。")
    try:
        item = analytics.update_syndrome_monitoring_rule(
            syndrome_code,
            enabled=body.enabled,
            red_yoy_pct=body.red_yoy_pct,
            red_mom_pct=body.red_mom_pct,
            amber_yoy_pct=body.amber_yoy_pct,
            amber_mom_pct=body.amber_mom_pct,
            sentinel_drugs=body.sentinel_drugs,
            clinical_signal_note=body.clinical_signal_note,
            response_advice=body.response_advice,
            actor_ctx=actor_ctx,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.get("/api/essential-drugs")
def essential_drugs(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(overview_actor),
):
    """药政管理 2.3.3：基本药物配备使用情况分析（配备率、处方与金额占比及达标考核）。"""
    target_scope = staff_scope(actor, scope)
    if month not in MONTHS:
        raise HTTPException(422, f"不支持的月份：{month}")
    return analytics.get_essential_drug_analysis(target_scope, month=month)


# ---------------- 药事智能体 DSH SSE Streaming Chat, Attachments, Threads & Office Reports ----------------


@agent_router.post("/api/agent/attachments", status_code=201)
async def upload_agent_attachment(
    file: UploadFile = File(...),
    scope: str | None = Form(default=None),
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """上传图片或文档附件（按权限范围隔离），图片做格式核验，文档结合本地 Office 引擎解析。"""
    target_scope = staff_scope(overview_actor(actor_ctx), scope)
    require_permission(
        actor_ctx,
        "use_agent",
        category="agent",
        action="上传智能体图片或附件",
        target=file.filename or "attachment",
    )
    raw = await file.read()
    try:
        item = office_service.save_and_process_attachment(
            scope=target_scope,
            filename=file.filename or "attachment",
            content_type=file.content_type or "",
            raw_bytes=raw,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="agent",
        action="上传智能体附件",
        target=f"{item['filename']} ({item['kind']})",
        result="success",
        detail={
            "scope": target_scope,
            "attachment_id": item["id"],
            "size_bytes": item["size_bytes"],
            "office_note": item["office_note"],
        },
    )
    return {"item": item}


@agent_router.get("/api/agent/attachments/{attachment_id}")
def download_agent_attachment(
    attachment_id: str,
    scope: str | None = None,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    rec = office_service.get_attachment_record(attachment_id, target_scope)
    if not rec or not Path(rec["storage_path"]).is_file():
        raise HTTPException(404, "未找到该附件。")
    return FileResponse(
        Path(rec["storage_path"]),
        filename=rec["filename"],
        media_type=rec["mime_type"],
    )


@agent_router.get("/api/agent/attachments/{attachment_id}/preview/{page}")
def preview_agent_attachment_page(
    attachment_id: str,
    page: int,
    scope: str | None = None,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    rec = office_service.get_attachment_record(attachment_id, target_scope)
    if not rec:
        raise HTTPException(404, "未找到该附件。")
    matched = next((p for p in rec.get("preview_images") or [] if int(p.get("page", 0)) == page), None)
    if not matched or not Path(matched["path"]).is_file():
        raise HTTPException(404, "未找到该附件预览页。")
    return FileResponse(Path(matched["path"]), media_type="image/png")


@agent_router.get("/api/agent/threads")
def list_agent_threads(
    scope: str | None = None,
    month: str = "",
    portal: str = "",
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    return {"items": report_service.list_threads(target_scope, month=month, portal=portal)}


@agent_router.post("/api/agent/threads/sync")
def sync_agent_thread_turn(
    body: AgentThreadTurnSync,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    target_scope = staff_scope(overview_actor(actor_ctx), body.scope)
    require_permission(
        actor_ctx,
        "use_agent",
        category="agent",
        action="保存对话线程记录",
        target=body.thread_id,
    )
    if body.month not in MONTHS:
        raise HTTPException(422, "不支持的统计月份。")
    saved = report_service.save_thread_turn(
        thread_id=body.thread_id,
        scope=target_scope,
        portal=body.portal or _portal_for_scope(target_scope) or "commission",
        month=body.month,
        title=body.title or str(body.turn.get("question") or "月度报告任务"),
        turn_record=body.turn,
        sdk_session_id=f"dsh-{body.thread_id}",
        sdk_session_ready=False,
    )
    return {"item": saved}


@agent_router.delete("/api/agent/threads/{thread_id}")
def delete_agent_thread(
    thread_id: str,
    scope: str | None = None,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    target_scope = staff_scope(overview_actor(actor_ctx), scope)
    require_permission(
        actor_ctx,
        "use_agent",
        category="agent",
        action="删除持久化会话",
        target=thread_id,
    )
    deleted = report_service.delete_thread(thread_id, target_scope)
    return {"ok": deleted}


@agent_router.post("/api/agent/chat/stream")
async def agent_chat_stream(body: AgentChatRequest, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    """药事智能体 DSH 流式问数接口（支持持久化会话 resume_session、多模态图片/附件与思考深度）。"""
    target_scope = staff_scope(overview_actor(actor_ctx), body.scope)
    require_permission(
        actor_ctx,
        "use_agent",
        category="agent",
        action="调用药事智能体问数",
        target=body.skill_hint or (",".join(body.skill_hints) if body.skill_hints else "general-chat"),
    )
    if body.month not in MONTHS:
        raise HTTPException(422, "不支持的统计月份。")

    clean_question = (body.question or "").strip()
    if len(clean_question) < 2 and not body.attachment_ids:
        raise HTTPException(422, "请输入至少 2 个字的问题，或上传图片/文档附件。")
    if not clean_question and body.attachment_ids:
        clean_question = "请查看并解读上传的图片或附件内容。"

    clean_model = (body.model or "").strip() if body.model is not None else ""
    if clean_model and any(ch.isspace() or ord(ch) < 32 for ch in clean_model):
        raise HTTPException(422, "模型标识格式无效。")

    eff_effort: str | None = None
    if body.reasoning_effort is not None:
        eff_effort = body.reasoning_effort.strip().lower()
        if eff_effort not in VALID_REASONING_EFFORTS:
            raise HTTPException(422, "思考深度仅支持：默认（留空）、off、low、high、max。")

    requested_skills = body.skill_hints if body.skill_hints else ([body.skill_hint] if body.skill_hint else [])
    target_portal = body.portal.strip() or _portal_for_scope(target_scope) or "commission"
    for sid in requested_skills:
        sk = ops_service.get_skill(sid)
        if sk is not None:
            if not sk["enabled"]:
                ops_service.record_audit_log(
                    actor_ctx=actor_ctx,
                    category="agent",
                    action="调用已停用技能",
                    target=f"{sk['name']} ({sid})",
                    result="blocked",
                    detail={"reason": "技能已在运营后台停用"},
                )
                raise HTTPException(403, f"技能「{sk['name']}」已在运营后台停用，请联系平台运营管理员。")
            if target_portal and target_portal not in sk["allowed_portals"]:
                ops_service.record_audit_log(
                    actor_ctx=actor_ctx,
                    category="agent",
                    action="越权调用未授权技能",
                    target=f"{sk['name']} ({sid})",
                    result="blocked",
                    detail={"target_portal": target_portal, "allowed_portals": sk["allowed_portals"]},
                )
                raise HTTPException(403, f"技能「{sk['name']}」未向当前工作台端开放，请在运营后台调整授权。")

    resolved_attachments: list[dict[str, Any]] = []
    if body.attachment_ids:
        try:
            resolved_attachments = office_service.resolve_attachments_for_turn(body.attachment_ids, target_scope)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

    thread_id = (body.thread_id or "").strip() or f"th-{secrets.token_hex(8)}"
    existing_thread = report_service.get_thread(thread_id, target_scope)
    if existing_thread and existing_thread["month"] != body.month:
        raise HTTPException(422, "原会话与当前统计月份不一致，请新建任务。")
    sdk_session_id = existing_thread["sdk_session_id"] if existing_thread else f"dsh-{thread_id}"
    should_resume_sdk = bool(existing_thread and existing_thread["sdk_session_ready"])
    session_dir = report_service.thread_session_dir(thread_id)

    previous = None
    if not should_resume_sdk and body.previous_turn_id:
        try:
            previous, _ = report_service.read_answer(body.previous_turn_id, target_scope, body.month)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
    prompt = clean_question
    if previous:
        prompt = (
            f"上轮问题：{previous['question']}\n上轮回答：{previous['answer'][:4000]}\n"
            f"本轮问题：{clean_question}"
        )

    run_id = secrets.token_hex(16)
    ev_q: queue.Queue[dict[str, Any] | None] = queue.Queue()
    collected_tool_events: list[dict[str, Any]] = []
    chat_runner = _resolve_chat_runner()
    last_chart_sig: tuple[str, ...] = ()
    token_preview_checked = False

    def _emit_preview_charts(*, skill_override: str = "", skills_override: list[str] | None = None) -> None:
        nonlocal last_chart_sig
        try:
            tools_so_far = [str(t.get("tool") or "") for t in collected_tool_events if t.get("tool")]
            eff_skills = skills_override if skills_override is not None else requested_skills
            eff_skill = skill_override or (eff_skills[0] if eff_skills else body.skill_hint)
            preview = charts.build_report_charts(
                target_scope,
                body.month,
                skill=eff_skill,
                skills=eff_skills,
                tools_used=tools_so_far,
                question=clean_question,
            )
            sig = tuple(str(c.get("id") or "") for c in preview)
            if sig and sig != last_chart_sig:
                last_chart_sig = sig
                ev_q.put({"type": "charts", "charts": preview})
        except Exception:
            pass

    def emit_and_record(ev: dict[str, Any]) -> None:
        nonlocal token_preview_checked
        ev_type = ev.get("type")
        if ev_type == "tool_result":
            collected_tool_events.append(ev)
            ev_q.put(ev)
            _emit_preview_charts()
            return
        if ev_type == "token" and not token_preview_checked:
            token_preview_checked = True
            if not last_chart_sig:
                _emit_preview_charts()
        ev_q.put(ev)

    def worker():
        try:
            cache_eligible = (
                chat_runner is dsh_agent.run_workbuddy_chat
                and not should_resume_sdk
                and not body.previous_turn_id
                and not resolved_attachments
                and not body.bypass_cache
            )
            cache_key = ""
            live_fingerprint = ""
            if cache_eligible:
                llm_cfg = ops_service.get_effective_llm_settings()
                eff_cache_model = clean_model or str(llm_cfg.get("model") or "")
                eff_cache_effort = eff_effort if eff_effort is not None else str(llm_cfg.get("reasoning_effort") or "")
                if (
                    not eff_cache_effort
                    and eff_cache_model != "deepseek-reasoner"
                    and len(requested_skills) == 1
                    and requested_skills[0] in dsh_agent.FAST_REPORT_SKILLS
                ):
                    eff_cache_effort = "off"
                cache_key = report_service.make_preset_cache_key(
                    scope=target_scope,
                    month=body.month,
                    portal=target_portal,
                    skills=requested_skills,
                    model=eff_cache_model,
                    effort=eff_cache_effort,
                    question=clean_question,
                )
                live_fingerprint = report_service.compute_data_fingerprint(target_scope, body.month)
                cached = report_service.get_preset_cache(cache_key, live_fingerprint)
            else:
                cached = None

            if cached is not None:
                emit_and_record({"type": "status", "message": "已核对实时数据指纹，正在流式输出核查结果..."})
                for step in cached.get("trace_steps") or []:
                    emit_and_record(
                        {
                            "type": "tool_call",
                            "tool": step.get("tool", ""),
                            "label": step.get("label", ""),
                        }
                    )
                    time.sleep(0.06)
                    emit_and_record(
                        {
                            "type": "tool_result",
                            "tool": step.get("tool", ""),
                            "label": step.get("label", ""),
                            "summary": step.get("summary", ""),
                            "args": step.get("args") or {},
                        }
                    )
                cached_answer = dsh_agent.sanitize_public_text(
                    str(cached.get("answer") or ""),
                    scope=target_scope,
                    scope_name=str(cached.get("scope_name") or ""),
                )
                chunk_size = 90
                for offset in range(0, len(cached_answer), chunk_size):
                    emit_and_record({"type": "token", "text": cached_answer[offset : offset + chunk_size]})
                    time.sleep(0.015)

                facts = analytics.build_monthly_facts(target_scope, body.month)
                res = {
                    **cached,
                    "answer": cached_answer,
                    "question": clean_question,
                    "attachments": [],
                    "sdk_session_id": "",
                    "sdk_session_resumed": False,
                    "cache_hit": True,
                    "_facts": facts,
                }
            else:
                inspect_target = getattr(chat_runner, "side_effect", None)
                if not callable(inspect_target):
                    inspect_target = chat_runner
                sig = inspect.signature(inspect_target)
                accepted_params = sig.parameters
                has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in accepted_params.values())
                chat_kwargs: dict[str, Any] = {}
                if body.skill_hints and (has_var_kw or "skill_hints" in accepted_params):
                    chat_kwargs["skill_hints"] = body.skill_hints
                if has_var_kw or "session_id" in accepted_params:
                    chat_kwargs["session_id"] = sdk_session_id
                if has_var_kw or "resume_session" in accepted_params:
                    chat_kwargs["resume_session"] = should_resume_sdk
                if has_var_kw or "session_dir" in accepted_params:
                    chat_kwargs["session_dir"] = session_dir
                if clean_model and (has_var_kw or "model" in accepted_params):
                    chat_kwargs["model"] = clean_model
                if eff_effort is not None and (has_var_kw or "reasoning_effort" in accepted_params):
                    chat_kwargs["reasoning_effort"] = eff_effort
                if resolved_attachments and (has_var_kw or "attachments" in accepted_params):
                    chat_kwargs["attachments"] = resolved_attachments

                res = chat_runner(
                    target_scope,
                    prompt,
                    skill_hint=body.skill_hint,
                    month=body.month,
                    on_event=emit_and_record,
                    **chat_kwargs,
                )
                if cache_eligible and cache_key and live_fingerprint and res.get("answer"):
                    try:
                        report_service.save_preset_cache(
                            cache_key,
                            scope=target_scope,
                            month=body.month,
                            skill_id=str(res.get("skill") or body.skill_hint or "general-chat"),
                            question=clean_question,
                            data_fingerprint=live_fingerprint,
                            model=str(res.get("model") or clean_model or ""),
                            payload=res,
                        )
                    except Exception:
                        pass

            res["question"] = clean_question
            res["thread_id"] = thread_id
            if "attachments" not in res:
                res["attachments"] = [a["public"] for a in resolved_attachments]
            if "reasoning_effort" not in res:
                res["reasoning_effort"] = eff_effort or ""
            facts = res.pop("_facts")
            res["report_charts"] = charts.build_report_charts(
                target_scope,
                body.month,
                skill=str(res.get("skill") or body.skill_hint or ""),
                skills=res.get("skills") if "skills" in res else requested_skills,
                tools_used=res.get("tools_used") or [],
                question=clean_question,
                facts=facts,
            )
            res["turn_id"] = report_service.archive_answer(res, facts)

            turn_record = {
                "id": f"turn-{res['turn_id'][:12]}",
                "question": clean_question,
                "skillId": res.get("skill") or body.skill_hint or "general-chat",
                "skillIds": res.get("skills") if "skills" in res else requested_skills,
                "attachments": res.get("attachments") or [],
                "reasoningEffort": res.get("reasoning_effort") or "",
                "thinkingText": res.get("thinking_text") or "",
                "running": False,
                "statusMsg": "分析完成",
                "streamText": res.get("answer") or "",
                "revealDone": True,
                "toolEvents": collected_tool_events or res.get("trace_steps") or [],
                "result": res,
                "error": "",
                "exportedDoc": None,
                "showHandoff": False,
            }
            report_service.save_thread_turn(
                thread_id=thread_id,
                scope=target_scope,
                portal=target_portal,
                month=body.month,
                title=clean_question,
                turn_record=turn_record,
                sdk_session_id=sdk_session_id,
                sdk_session_ready=bool(res.get("sdk_session_id")),
                reasoning_effort=str(res.get("reasoning_effort") or ""),
            )

            ops_service.record_audit_log(
                actor_ctx=actor_ctx,
                category="agent",
                action="调用智能体问数",
                target=",".join(res.get("skills") or [res.get("skill") or body.skill_hint or "general-chat"]),
                result="success",
                detail={
                    "scope": target_scope,
                    "month": body.month,
                    "thread_id": thread_id,
                    "sdk_session_resumed": bool(res.get("sdk_session_resumed")),
                    "model": res.get("model", ""),
                    "reasoning_effort": res.get("reasoning_effort", ""),
                    "attachments_count": len(resolved_attachments),
                    "tools_used": res.get("tools_used", []),
                    "question": clean_question[:120],
                },
            )
            ev_q.put({"type": "done", "result": res})
        except Exception as exc:
            err_msg = dsh_agent.friendly_agent_error(exc)
            ops_service.record_audit_log(
                actor_ctx=actor_ctx,
                category="agent",
                action="调用智能体问数",
                target=body.skill_hint or (",".join(body.skill_hints) if body.skill_hints else "general-chat"),
                result="failed",
                detail={"scope": target_scope, "thread_id": thread_id, "error": err_msg[:200]},
            )
            ev_q.put({"type": "error", "message": err_msg})
        finally:
            with DEMO_LOCK:
                ACTIVE_CHATS.discard(run_id)
            ev_q.put(None)

    with DEMO_LOCK:
        ACTIVE_CHATS.add(run_id)
        try:
            threading.Thread(target=worker, daemon=True).start()
        except RuntimeError:
            ACTIVE_CHATS.discard(run_id)
            raise

    async def event_gen():
        while True:
            item = await asyncio.to_thread(ev_q.get)
            if item is None:
                break
            yield {"event": item["type"], "data": json.dumps(item, ensure_ascii=False)}

    return EventSourceResponse(
        event_gen(),
        sep="\n",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@agent_router.get("/api/reports")
def list_reports(scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    return {"items": report_service.list_reports(target_scope)}


@agent_router.get("/api/reports/batch-status")
def get_reports_batch_status(scope: str | None = None, actor: str = Depends(overview_actor)):
    """返回夜间离线预聚合引擎状态及当前权限范围内的后台报告异步任务与未读完成提醒。"""
    target_scope = staff_scope(actor, scope)
    return report_service.get_batch_job_status(target_scope)


@agent_router.post("/api/reports/{job_id}/ack")
def ack_report_notification(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    ok = report_service.ack_report_notification(job_id, target_scope)
    return {"ok": ok, "id": job_id}


@agent_router.post("/api/reports", status_code=202)
def create_monthly_report(
    body: MonthlyReportCreate,
    req: Request,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    target_scope = staff_scope(overview_actor(actor_ctx), body.scope)
    require_permission(
        actor_ctx,
        "generate_report",
        category="report",
        action="编制月度供需报告",
        target=f"{target_scope} · {body.month}",
    )
    if body.month not in MONTHS:
        raise HTTPException(422, "不支持的统计月份。")
    monthly_sk = ops_service.get_skill("monthly-redhead-report")
    target_portal = _portal_for_scope(target_scope)
    if monthly_sk is not None and (
        not monthly_sk["enabled"] or (target_portal and target_portal not in monthly_sk["allowed_portals"])
    ):
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="report",
            action="调用月度供需报告技能",
            target="monthly-redhead-report",
            result="blocked",
            detail={"enabled": monthly_sk["enabled"], "allowed_portals": monthly_sk["allowed_portals"]},
        )
        raise HTTPException(403, "技能「月度供需报告」已在运营后台停用或未向当前端开放。")
    if not ops_service.get_effective_llm_settings()["key_configured"]:
        raise HTTPException(
            409,
            "请先在运营后台「技能与模型 → 模型与密钥配置」配置模型密钥，或在项目根目录 .env 填写 DEEPSEEK_API_KEY 后再生成月报。",
        )
    template = "provincial_monthly" if target_scope == PROVINCE_SCOPE else body.template_type
    with DEMO_LOCK:
        job_id, is_new = report_service.create_monthly_job(target_scope, body.month, template, focus=body.focus)
        if is_new:
            req.app.state.pool.submit(report_service.run_monthly_job, job_id)
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="report",
        action="提交月度供需报告任务",
        target=f"{job_id} ({target_scope} · {body.month})",
        result="success",
        detail={"template_type": template, "queued": is_new},
    )
    return {"id": job_id, "queued": is_new}


@agent_router.post("/api/reports/topic-brief", status_code=201)
def create_topic_brief(body: TopicExportRequest, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    target_scope = staff_scope(overview_actor(actor_ctx), body.scope)
    require_permission(
        actor_ctx,
        "generate_report",
        category="report",
        action="导出 Word 分析报告",
        target=body.title or body.turn_id or target_scope,
    )
    try:
        with DEMO_LOCK:
            out = report_service.export_topic_brief(
                scope=target_scope,
                month=body.month,
                title=body.title,
                turn_id=body.turn_id,
                question=body.question,
                answer=body.answer,
                tools_used=body.tools_used,
                monograph_citations=body.monograph_citations,
                report_style=body.report_style,
            )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    if body.turn_id:
        report_service.attach_exported_doc_to_turn(target_scope, body.turn_id, out)
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="report",
        action="导出 Word 分析报告",
        target=out.get("title") or out.get("id") or target_scope,
        result="success",
        detail={"report_id": out.get("id"), "scope": target_scope, "month": body.month},
    )
    return out


@agent_router.get("/api/reports/{job_id}")
def get_report_detail(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    return row


@agent_router.get("/api/reports/{job_id}/word")
def download_report_word(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    path = report_service.report_file_path(job_id)
    if row["status"] != "ready" or not path.is_file():
        raise HTTPException(409, "报告尚未生成就绪。")
    safe_name = f"{row['title']}.docx".replace("/", "-")
    return FileResponse(
        path,
        filename=safe_name,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


@agent_router.get("/api/reports/{job_id}/pdf")
def download_report_pdf(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    """使用本地 Office 引擎（deepseek_harness.office.convert）将已生成的 Word 报告实时转换为 PDF。"""
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    path = report_service.report_file_path(job_id)
    if row["status"] != "ready" or not path.is_file():
        raise HTTPException(409, "报告尚未生成就绪。")
    try:
        pdf_path = office_service.convert_docx_to_pdf(path)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    safe_name = f"{row['title']}.pdf".replace("/", "-")
    return FileResponse(pdf_path, filename=safe_name, media_type="application/pdf")


@agent_router.get("/api/reports/{job_id}/preview")
def preview_report_pages(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    """使用本地 Office 引擎（deepseek_harness.office.render_images）渲染 Word 报告页面 PNG 清单。"""
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    path = report_service.report_file_path(job_id)
    if row["status"] != "ready" or not path.is_file():
        raise HTTPException(409, "报告尚未生成就绪。")
    try:
        rendered = office_service.render_document_preview_images(path)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    return {
        "job_id": job_id,
        "title": row["title"],
        "page_count": rendered["page_count"],
        "rendered_count": rendered["rendered_count"],
        "dpi": rendered["dpi"],
        "missing_fonts": rendered["missing_fonts"],
        "pages": [
            {
                "index": p["index"],
                "page": p["page"],
                "width": p["width"],
                "height": p["height"],
                "url": f"/api/reports/{job_id}/preview/{p['index']}?scope={target_scope}",
            }
            for p in rendered["pages"]
        ],
    }


@agent_router.get("/api/reports/{job_id}/preview/{page_index}")
def get_report_preview_image(
    job_id: str,
    page_index: int,
    scope: str | None = None,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    path = report_service.report_file_path(job_id)
    if row["status"] != "ready" or not path.is_file():
        raise HTTPException(409, "报告尚未生成就绪。")
    try:
        rendered = office_service.render_document_preview_images(path)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    page_item = next((p for p in rendered["pages"] if int(p["index"]) == page_index), None)
    if not page_item:
        raise HTTPException(404, "预览页码不存在。")
    img_path = Path(rendered["dir"]) / page_item["filename"]
    if not img_path.is_file():
        raise HTTPException(404, "预览图片文件不存在。")
    return FileResponse(img_path, media_type="image/png")


def _sample_names(scope: str) -> tuple[str, ...]:
    if scope == PROVINCE_SCOPE:
        return report_service.SAMPLE_FILES
    _, orgs = analytics.resolve_scope_orgs(scope)
    return (report_service.SAMPLE_FILES[1],) if any(o["std_org_id"] == "hf_lead" for o in orgs) else ()


@agent_router.get("/api/samples")
def list_samples(actor: str = Depends(overview_actor)):
    root = report_service.SAMPLES_DIR
    allowed = _sample_names(actor)

    def describe(folder, base_url):
        manifest = json.loads((folder / report_service.SAMPLE_MANIFEST).read_text())
        return {
            "snapshot_id": manifest["snapshot_id"],
            "as_of": manifest.get("as_of"),
            "source": manifest.get("source", "按所存事实快照生成"),
            "items": [
                {
                    "filename": name,
                    "size_kb": round((folder / name).stat().st_size / 1024, 1),
                    "snapshot_id": manifest["snapshot_id"],
                    "sha256": manifest["files"][name],
                    "download_url": f"{base_url}/{name}",
                }
                for name in allowed
                if name in manifest["files"]
            ],
        }

    with report_service.sample_lock(shared=True):
        result = describe(root, "/api/samples")
        result["history"] = [
            describe(folder, f"/api/samples/history/{sid}")
            for sid, folder in report_service.sample_history().items()
            if sid != result["snapshot_id"] and allowed
        ]
    return result


@agent_router.get("/api/samples/{filename}/pdf")
def download_sample_pdf(filename: str, actor: str = Depends(overview_actor)):
    root = report_service.SAMPLES_DIR
    if filename not in _sample_names(actor) or not (root / filename).is_file():
        raise HTTPException(404, "当前范围没有该样稿。")
    try:
        pdf_path = office_service.convert_docx_to_pdf(root / filename)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    pdf_name = Path(filename).with_suffix(".pdf").name
    return FileResponse(pdf_path, filename=pdf_name, media_type="application/pdf")


@agent_router.get("/api/samples/{filename}/preview")
def preview_sample_pages(filename: str, actor: str = Depends(overview_actor)):
    root = report_service.SAMPLES_DIR
    if filename not in _sample_names(actor) or not (root / filename).is_file():
        raise HTTPException(404, "当前范围没有该样稿。")
    try:
        rendered = office_service.render_document_preview_images(root / filename)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    return {
        "filename": filename,
        "title": Path(filename).stem,
        "page_count": rendered["page_count"],
        "rendered_count": rendered["rendered_count"],
        "dpi": rendered["dpi"],
        "missing_fonts": rendered["missing_fonts"],
        "pages": [
            {
                "index": p["index"],
                "page": p["page"],
                "width": p["width"],
                "height": p["height"],
                "url": f"/api/samples/{filename}/preview/{p['index']}",
            }
            for p in rendered["pages"]
        ],
    }


@agent_router.get("/api/samples/{filename}/preview/{page_index}")
def get_sample_preview_image(filename: str, page_index: int, actor: str = Depends(overview_actor)):
    root = report_service.SAMPLES_DIR
    if filename not in _sample_names(actor) or not (root / filename).is_file():
        raise HTTPException(404, "当前范围没有该样稿。")
    try:
        rendered = office_service.render_document_preview_images(root / filename)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from None
    page_item = next((p for p in rendered["pages"] if int(p["index"]) == page_index), None)
    if not page_item:
        raise HTTPException(404, "预览页码不存在。")
    img_path = Path(rendered["dir"]) / page_item["filename"]
    if not img_path.is_file():
        raise HTTPException(404, "预览图片文件不存在。")
    return FileResponse(img_path, media_type="image/png")


@agent_router.get("/api/samples/history/{snapshot_id}/{filename}")
@agent_router.get("/api/samples/{filename}")
def download_sample(filename: str, actor: str = Depends(overview_actor), snapshot_id: str = ""):
    root = report_service.SAMPLES_DIR
    if snapshot_id:
        if not re.fullmatch(r"(?:legacy-)?[0-9a-f]{16}", snapshot_id):
            raise HTTPException(404, "样稿快照不存在。")
        with report_service.sample_lock(shared=True):
            root = report_service.sample_history().get(snapshot_id)
        if root is None:
            raise HTTPException(404, "样稿快照不存在。")
    if filename not in _sample_names(actor) or not (root / filename).is_file():
        raise HTTPException(404, "当前范围没有该样稿。")
    return FileResponse(
        root / filename,
        filename=filename,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


# ---------------- Operations & Governance Admin APIs ----------------


def _require_admin_actor(
    req: Request,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
) -> dict[str, Any]:
    require_admin_auth(req)
    return actor_ctx


@agent_router.get("/api/admin/auth/status")
def admin_auth_status(req: Request):
    username = current_admin_login(req)
    return {"authenticated": bool(username), "username": username or ""}


@agent_router.post("/api/admin/auth/login")
def admin_auth_login(
    body: AdminLoginRequest,
    response: Response,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    username = body.username.strip()
    if not verify_admin_credentials(username, body.password.get_secret_value()):
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="account",
            action="登录运营后台",
            target=username or "unknown",
            result="blocked",
            detail={"reason": "invalid_credentials"},
        )
        raise HTTPException(401, "账号或密码错误，请重新输入。")

    admin_token = issue_admin_token(username)
    session_token = _sign(PROVINCE_SCOPE)
    admin_actor = ops_service.resolve_actor_context(PROVINCE_SCOPE)
    response.set_cookie(ADMIN_AUTH_COOKIE, admin_token, httponly=True, samesite="strict")
    response.set_cookie(COOKIE_NAME, session_token, httponly=True, samesite="strict")
    ops_service.record_audit_log(
        actor_ctx=admin_actor,
        category="account",
        action="登录运营后台",
        target=username,
        result="success",
    )
    return {
        "authenticated": True,
        "username": username,
        "admin_ticket": admin_token,
        "session_ticket": session_token,
        "actor": admin_actor,
    }


@agent_router.post("/api/admin/auth/logout")
def admin_auth_logout(
    req: Request,
    response: Response,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    prev_user = current_admin_login(req)
    response.delete_cookie(ADMIN_AUTH_COOKIE, httponly=True, samesite="strict")
    if prev_user:
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="account",
            action="退出运营后台",
            target=prev_user,
            result="success",
        )
    return {"authenticated": False}


def _require_any_admin_perm(actor_ctx: dict[str, Any], target: str) -> None:
    if actor_ctx["scope"] == "patient":
        raise HTTPException(403, "请先选择平台运营管理员身份。")
    perms = set(actor_ctx.get("permissions") or [])
    if not (perms & {"manage_accounts", "manage_skills", "view_audit_log"}):
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="system",
            action="访问运营后台",
            target=target,
            result="blocked",
            detail={"role_id": actor_ctx["role_id"]},
        )
        raise HTTPException(403, f"当前角色「{actor_ctx['role_name']}」无运营后台访问权限。")


@agent_router.get("/api/admin/overview")
def admin_overview(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    _require_any_admin_perm(actor_ctx, "/api/admin/overview")
    return ops_service.get_ops_overview()


@agent_router.get("/api/admin/accounts")
def admin_list_accounts(
    scope_id: str = "",
    role_id: str = "",
    status: str = "",
    query: str = "",
    actor_ctx: dict[str, Any] = Depends(_require_admin_actor),
):
    require_permission(actor_ctx, "manage_accounts", category="account", action="查询账号列表", target="ops_accounts")
    return {"items": ops_service.list_accounts(scope_id=scope_id, role_id=role_id, status=status, query=query)}


@agent_router.post("/api/admin/accounts", status_code=201)
def admin_create_account(body: AdminAccountCreate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="account", action="新建运营账号", target=body.username)
    try:
        item = ops_service.create_account(
            username=body.username,
            display_name=body.display_name,
            role_id=body.role_id,
            scope_id=body.scope_id,
            phone=body.phone,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.patch("/api/admin/accounts/{account_id}")
def admin_update_account(
    account_id: str,
    body: AdminAccountUpdate,
    actor_ctx: dict[str, Any] = Depends(_require_admin_actor),
):
    require_permission(actor_ctx, "manage_accounts", category="account", action="更新账号配置", target=account_id)
    try:
        item = ops_service.update_account(
            account_id,
            display_name=body.display_name,
            role_id=body.role_id,
            scope_id=body.scope_id,
            phone=body.phone,
            status=body.status,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.delete("/api/admin/accounts/{account_id}")
def admin_delete_account(account_id: str, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="account", action="删除账号", target=account_id)
    try:
        ops_service.delete_account(account_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"ok": True}


@agent_router.get("/api/admin/roles")
def admin_list_roles(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="role", action="查询角色权限矩阵", target="ops_roles")
    return {
        "items": ops_service.list_roles(),
        "permission_catalog": list(ops_service.ALL_PERMISSIONS),
    }


@agent_router.patch("/api/admin/roles/{role_id}")
def admin_update_role(role_id: str, body: AdminRoleUpdate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="role", action="更新角色权限", target=role_id)
    try:
        item = ops_service.update_role_permissions(
            role_id,
            role_name=body.role_name,
            description=body.description,
            permissions=body.permissions,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.get("/api/admin/orgs")
def admin_list_orgs(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="org", action="查询机构三源映射", target="orgs")
    return {"items": ops_service.list_orgs_mapping()}


@agent_router.patch("/api/admin/orgs/{std_org_id}")
def admin_update_org(std_org_id: str, body: AdminOrgUpdate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_accounts", category="org", action="维护机构三源映射", target=std_org_id)
    try:
        item = ops_service.update_org_mapping(
            std_org_id,
            leader=body.leader,
            phone=body.phone,
            status=body.status,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.get("/api/admin/skills")
def admin_list_skills(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="查询技能列表", target="ops_skills")
    return {
        "items": ops_service.list_skills(),
        "mcp_tools": list(ops_service.MCP_TOOL_CATALOG),
    }


@agent_router.post("/api/admin/skills", status_code=201)
def admin_create_skill(body: AdminSkillCreate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="新建自定义技能", target=body.skill_id)
    try:
        item = ops_service.create_skill(
            skill_id=body.skill_id,
            name=body.name,
            category=body.category,
            description=body.description,
            prompt_template=body.prompt_template,
            instruction_md=body.instruction_md,
            allowed_portals=body.allowed_portals,
            allowed_tools=body.allowed_tools,
            required_tool=body.required_tool,
            enabled=body.enabled,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.patch("/api/admin/skills/{skill_id}")
def admin_update_skill(skill_id: str, body: AdminSkillUpdate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="更新技能配置", target=skill_id)
    try:
        item = ops_service.update_skill(
            skill_id,
            name=body.name,
            description=body.description,
            prompt_template=body.prompt_template,
            instruction_md=body.instruction_md,
            allowed_portals=body.allowed_portals,
            allowed_tools=body.allowed_tools,
            required_tool=body.required_tool,
            enabled=body.enabled,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.post("/api/admin/skills/{skill_id}/reset")
def admin_reset_skill(skill_id: str, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="恢复技能默认配置", target=skill_id)
    try:
        item = ops_service.reset_builtin_skill(skill_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@agent_router.delete("/api/admin/skills/{skill_id}")
def admin_delete_skill(skill_id: str, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="删除自定义技能", target=skill_id)
    try:
        ops_service.delete_skill(skill_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"ok": True}


@agent_router.get("/api/admin/runtime")
def admin_get_runtime(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="查看模型配置", target="ops_runtime")
    return ops_service.get_runtime_config_public()


@agent_router.patch("/api/admin/runtime")
def admin_update_runtime(body: AdminRuntimeUpdate, actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="更新模型与沙箱配置", target=body.model or "default")
    try:
        return ops_service.update_runtime_config(
            base_url=body.base_url,
            model=body.model,
            reasoning_effort=body.reasoning_effort,
            request_timeout_seconds=body.request_timeout_seconds,
            number_whitelist_enabled=body.number_whitelist_enabled,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@agent_router.get("/api/admin/office/status")
def admin_office_status(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="查看本地 Office 引擎状态", target="office_engine")
    return office_service.get_office_status()


@agent_router.post("/api/admin/office/install")
def admin_office_install(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="初始化本地 Office 离线引擎", target="office_engine")
    try:
        status = office_service.ensure_office_downloaded()
    except Exception as exc:
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category="runtime",
            action="初始化本地 Office 离线引擎",
            target="office_engine",
            result="failed",
            detail={"error": str(exc)[:240]},
        )
        raise HTTPException(502, f"下载本地 Office 引擎失败：{exc}") from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="runtime",
        action="初始化本地 Office 离线引擎",
        target="office_engine",
        result="success" if status.get("ready") else "failed",
        detail={"cache_dir": status.get("cache_dir", "")},
    )
    return status


@agent_router.put("/api/admin/runtime/secret")
def admin_update_runtime_secret(
    body: AdminRuntimeSecretUpdate,
    actor_ctx: dict[str, Any] = Depends(_require_admin_actor),
):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="配置模型密钥", target="llm_secrets")
    try:
        return ops_service.update_runtime_secret(api_key=body.api_key, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@agent_router.delete("/api/admin/runtime/secret")
def admin_clear_runtime_secret(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="清除运营后台模型密钥", target="llm_secrets")
    return ops_service.clear_runtime_secret(actor_ctx=actor_ctx)


@agent_router.post("/api/admin/runtime/test")
def admin_test_runtime(actor_ctx: dict[str, Any] = Depends(_require_admin_actor)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="执行模型连通性检测", target="ops_runtime")
    return ops_service.test_runtime_connectivity(actor_ctx)


@agent_router.get("/api/admin/audit-logs")
def admin_audit_logs(
    category: str = "",
    result: str = "",
    query: str = "",
    limit: int = Query(default=120, ge=1, le=300),
    actor_ctx: dict[str, Any] = Depends(_require_admin_actor),
):
    require_permission(actor_ctx, "view_audit_log", category="system", action="查询审计日志", target="ops_audit_logs")
    return {"items": ops_service.list_audit_logs(category=category, result=result, query=query, limit=limit)}
