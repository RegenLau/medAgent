"""FastAPI 后端主入口：三端 Web 工作台 API + 药事智能体 DSH SSE 流式接口 + 红头 Word 下载。"""

from __future__ import annotations

import asyncio
import fcntl
import hashlib
import hmac
import inspect
import json
import queue
import re
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, SecretStr
from sse_starlette.sse import EventSourceResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import analytics, office_service, ops_service, report_service
from .config import (
    DATA_DIR,
    DEFAULT_MONTH,
    MONTHS,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    REDHEAD_TITLE,
    SNAPSHOT_DATE,
    STATIC_DIR,
    VALID_REASONING_EFFORTS,
)
from .dsh_agent import friendly_agent_error, run_workbuddy_chat
from .seed_data import seed_all
from .db import get_conn

DEMO_LOCK = threading.RLock()
ACTIVE_CHATS: set[str] = set()
COOKIE_NAME = "pharmacy_dsh_session"
SIGNING_KEY = secrets.token_bytes(32)


@asynccontextmanager
async def lifespan(app: FastAPI):
    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    # 仅在启动初始化阶段加短时互斥锁，初始化完成后立即释放，避免跨端口或遗留实例阻塞新服务启动
    with (DATA_DIR / "startup_init.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            seed_all(force_reset=False)
            report_service.generate_takeaway_samples(force=False)
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="dsh-worker") as pool:
        app.state.pool = pool
        yield


app = FastAPI(title="湖北省药事智能体工作台", docs_url=None, redoc_url=None, lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]", "testserver"])


@app.middleware("http")
async def security_headers(req: Request, call_next):
    if req.method not in {"GET", "HEAD"}:
        origin = req.headers.get("origin")
        if req.headers.get("sec-fetch-site") == "cross-site" or (
            origin and urlsplit(origin).netloc != req.headers.get("host")
        ):
            return JSONResponse({"detail": "仅接受工作台本页发起的请求。"}, status_code=403)
    resp = await call_next(req)
    if req.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


def _sign(payload: str) -> str:
    mac = hmac.new(SIGNING_KEY, payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{mac}"


def _valid_identities() -> set[str]:
    orgs = analytics.list_orgs()
    return {PROVINCE_SCOPE, *{o["std_org_id"] for o in orgs}, *{o["ygt_id"] for o in orgs}}


def _portal_for_scope(scope: str) -> str:
    if scope == PROVINCE_SCOPE or scope.startswith("YGT_"):
        return "commission"
    if scope == "patient":
        return ""
    return "hospital"


def current_actor_ctx(req: Request) -> dict[str, Any]:
    raw = req.headers.get("x-dsh-session", req.cookies.get(COOKIE_NAME, ""))
    payload, sep, _ = raw.rpartition(".")
    if sep and payload and secrets.compare_digest(raw.encode(), _sign(payload).encode()):
        scope_part, _, acc_id = payload.partition("|")
        if scope_part in _valid_identities():
            try:
                return ops_service.resolve_actor_context(scope_part, acc_id or None)
            except PermissionError as exc:
                raise HTTPException(403, str(exc)) from None
    return ops_service.resolve_actor_context("patient")


def current_actor(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)) -> str:
    return str(actor_ctx["scope"])


_PERM_LABELS: dict[str, str] = {p["key"]: p["label"] for p in ops_service.ALL_PERMISSIONS}


def require_permission(
    actor_ctx: dict[str, Any],
    perm: str,
    *,
    category: str,
    action: str,
    target: str,
) -> None:
    if actor_ctx["scope"] == "patient":
        raise HTTPException(403, "请先选择工作台演示身份。")
    if not ops_service.has_permission(actor_ctx, perm):
        label = _PERM_LABELS.get(perm, perm)
        ops_service.record_audit_log(
            actor_ctx=actor_ctx,
            category=category,
            action=action,
            target=target,
            result="blocked",
            detail={"required_permission": perm, "role_id": actor_ctx["role_id"]},
        )
        raise HTTPException(403, f"当前角色「{actor_ctx['role_name']}」缺少「{label}」权限，操作已拦截。")


def overview_actor(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)) -> str:
    require_permission(actor_ctx, "view_overview", category="access", action="读取供需与库存", target=actor_ctx["scope"])
    return str(actor_ctx["scope"])


def staff_scope(actor: str, requested: str | None) -> str:
    if actor == "patient":
        raise HTTPException(403, "请先选择工作台演示身份。")
    target = requested or actor
    if target == actor:
        return target
    if target not in _valid_identities():
        raise HTTPException(422, "所选统计范围无效。")
    if actor == PROVINCE_SCOPE:
        return target
    if any(org["ygt_id"] == actor and org["std_org_id"] == target for org in analytics.list_orgs()):
        return target
    raise HTTPException(403, "当前演示身份不能访问该机构。")


# ---------------- Request Models ----------------


class SessionSelect(BaseModel):
    scope: str | None = None
    account_id: str | None = None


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


class PatientShortageCreate(BaseModel):
    std_org_id: str
    std_drug_id: str
    patient_alias: str = Field(default="李**", max_length=20)
    age_group: Literal["儿童", "成人", "老年"]
    source_channel: Literal["拍药盒OCR", "扫69码", "搜索选药", "处方码识别", "拍处方解析"] = "拍药盒OCR"
    requested_qty: int = Field(default=1, ge=1, le=20)
    expected_date: str = "2026-11-30"
    contact_phone: SecretStr
    client_request_id: UUID | None = None


class MiniappPharmacistAsk(BaseModel):
    question: str = Field(..., min_length=1, max_length=400)
    std_drug_id: str = ""
    std_org_id: str = ""


class ShortageUpdate(BaseModel):
    verify_type: Literal["待核实", "临时断货", "院内未配备", "规格不符"]
    status: Literal["待核实", "处理中", "已满足", "未解决"]
    resolution_note: str = Field(default="", max_length=300)
    alternative_drug_id: str = ""
    pharmacist_reviewed: bool = True


class SurplusReportCreate(BaseModel):
    std_org_id: str
    std_drug_id: str
    document_type: Literal["1", "2"]
    report_quantity: int = Field(ge=1, le=10000)
    batch_no: str = Field(default="", max_length=40)
    expire_date: str = Field(default="", max_length=20)
    contact_person: str = Field(default="", max_length=30)
    contact_phone: str = Field(default="", max_length=30)
    state: Literal["0", "1", "2"] = "2"


class SurplusStateUpdate(BaseModel):
    state: Literal["0", "1", "2", "3", "4", "5"]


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


# ---------------- Base & Config APIs ----------------


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "pharmacy-dsh-workbench"}


@app.get("/api/bootstrap")
def bootstrap(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    actor = str(actor_ctx["scope"])
    portal = _portal_for_scope(actor)
    orgs = analytics.list_orgs()
    llm = ops_service.get_effective_llm_settings()
    chat_skills = ops_service.list_skills(portal=portal, only_enabled=True, category="chat")
    all_enabled = ops_service.list_skills(portal=portal, only_enabled=True)
    accounts = [
        {
            "account_id": a["account_id"],
            "username": a["username"],
            "display_name": a["display_name"],
            "role_id": a["role_id"],
            "role_name": a["role_name"],
            "portal_type": a["portal_type"],
            "scope_id": a["scope_id"],
            "org_label": a["org_label"],
        }
        for a in ops_service.list_accounts(status="active")
    ]
    return {
        "current_scope": actor,
        "actor": actor_ctx,
        "province": {"id": PROVINCE_SCOPE, "name": PROVINCE_NAME, "redhead_title": REDHEAD_TITLE},
        "orgs": orgs,
        "accounts_preview": accounts,
        "months": MONTHS,
        "default_month": DEFAULT_MONTH,
        "snapshot_date": SNAPSHOT_DATE,
        "privacy_notice": "门急诊处方明细 idCardNo 已执行不可逆脱敏，仅留年龄段与性别用于供需分析",
        "llm": {
            "key_configured": llm["key_configured"],
            "api_key_masked": llm["api_key_masked"],
            "api_key_source": llm["api_key_source"],
            "api_key_source_label": llm["api_key_source_label"],
            "model": llm["model"],
            "model_options": llm["model_options"],
            "base_url": llm["base_url"],
            "reasoning_effort": llm["reasoning_effort"],
            "reasoning_effort_options": llm["reasoning_effort_options"],
            "deployment_mode": llm["deployment_mode"],
            "number_whitelist_enabled": llm["number_whitelist_enabled"],
        },
        "office": office_service.get_office_status(),
        "dsh_skills": [
            {
                "id": s["skill_id"],
                "name": s["name"],
                "prompt": s["prompt_template"],
                "category": s["category"],
                "allowed_tools": s["allowed_tools"],
                "version": s["version"],
            }
            for s in chat_skills
        ],
        "enabled_skills": [
            {
                "id": s["skill_id"],
                "name": s["name"],
                "prompt": s["prompt_template"],
                "category": s["category"],
                "allowed_tools": s["allowed_tools"],
                "version": s["version"],
            }
            for s in all_enabled
        ],
    }


@app.post("/api/session")
def set_session(body: SessionSelect, response: Response):
    if body.account_id:
        try:
            ctx = ops_service.resolve_actor_context("", body.account_id)
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from None
        ops_service.touch_account_login(ctx["account_id"])
        token = _sign(f"{ctx['scope']}|{ctx['account_id']}")
        response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="strict")
        return {"scope": ctx["scope"], "account_id": ctx["account_id"], "actor": ctx, "ticket": token}

    if not body.scope or body.scope not in _valid_identities():
        raise HTTPException(422, "所选演示身份范围无效。")
    ctx = ops_service.resolve_actor_context(body.scope)
    token = _sign(body.scope)
    response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="strict")
    return {"scope": body.scope, "account_id": "", "actor": ctx, "ticket": token}


@app.post("/api/demo/reset")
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


# ---------------- Drug Catalog & 37-Field Monograph APIs ----------------


@app.get("/api/drugs")
def search_drugs(
    query: str = "",
    category: str = "",
    drug_type: str = "",
    org_id: str = "",
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    scoped_org = ""
    if org_id.strip():
        scoped_org = staff_scope(overview_actor(actor_ctx), org_id.strip())
        if not any(o["std_org_id"] == scoped_org for o in analytics.list_orgs()):
            raise HTTPException(422, "所选机构无效。")
    return {
        "items": analytics.list_drugs(
            query=query,
            category=category,
            drug_type=drug_type,
            org_id=scoped_org,
        )
    }


@app.get("/api/monographs/{std_drug_id}")
def monograph_detail(std_drug_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    try:
        detail = analytics.get_monograph_detail(std_drug_id)
        if not ops_service.has_permission(actor_ctx, "view_overview"):
            detail["hospital_stocks"] = []
        elif actor_ctx["scope"] != PROVINCE_SCOPE:
            _, orgs = analytics.resolve_scope_orgs(actor_ctx["scope"])
            allowed = {org["std_org_id"] for org in orgs}
            detail["hospital_stocks"] = [row for row in detail["hospital_stocks"] if row["std_org_id"] in allowed]
        return detail
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


@app.get("/api/substitution/{std_drug_id}")
def substitution_card(std_drug_id: str, org_id: str = Query(default="hf_lead"), actor: str = Depends(overview_actor)):
    staff_scope(actor, org_id)
    try:
        return analytics.get_shortage_substitution_check(std_drug_id, org_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


# ---------------- Miniapp Patient Shortage & Hospital Closure APIs ----------------


def _miniapp_brief_card(detail: dict[str, Any]) -> dict[str, Any]:
    fmap = {f["key"]: f["value"] for f in detail["fields_37"]}
    return {
        "indication_label": detail["display_indication_label"],
        "indication": fmap.get("indication", ""),
        "dosage": fmap.get("dosage", ""),
        "warnings": fmap.get("warnings", ""),
        "children": fmap.get("warningsChildren", "") or detail["population_fallback_note"],
        "storage": fmap.get("storage", ""),
        "amend_date": detail["master"]["amend_date"],
    }


@app.get("/api/miniapp/recognize")
def miniapp_simulate_recognize(mode: Literal["box_ocr", "barcode", "rx_code"] = "box_ocr"):
    """模拟 AI 数智人药师拍药盒 OCR / 扫 69 码 / 处方码识药，直接带出标准品规与说明书摘要。"""
    presets = {
        "box_ocr": ("YP-1001", "拍药盒OCR", "识别到药盒文字：美林® 布洛芬混悬液 100mL:2g（上海强生），匹配度 99.2%"),
        "barcode": ("YP-1010", "扫69码", "扫描 EAN-13 条码 6901294120107：诺和灵30R 精蛋白生物合成人胰岛素注射液（冷链 2-8℃）"),
        "rx_code": ("YP-1004", "处方码识别", "解析院内处方二维码：希舒美 阿奇霉素干混悬剂 0.1g×6袋（儿童肺炎支原体处方）"),
    }
    drug_id, channel, msg = presets[mode]
    detail = analytics.get_monograph_detail(drug_id)
    return {
        "source_channel": channel,
        "recognition_note": msg,
        "drug": detail["master"],
        "brief_card": _miniapp_brief_card(detail),
    }


@app.get("/api/miniapp/parse-prescription")
def miniapp_parse_prescription(
    sample: Literal["tongji_peds", "tongji_chronic"] = "tongji_peds",
    filename: str = "",
):
    """模拟外院纸质处方拍照解析，识别出多条标准药品供患者勾选缺药品规或进入 AI 药师咨询。"""
    rx_presets = {
        "tongji_peds": {
            "rx_no": "TJ-OP-20261128-0418",
            "hospital_name": "华中科技大学同济医学院附属同济医院",
            "department": "儿科呼吸门诊",
            "diagnosis": "急性上呼吸道感染；肺炎支原体感染复诊",
            "rx_date": "2026-11-28",
            "age_group": "儿童",
            "items": [
                ("YP-1001", 1, "体温 ≥38.5℃ 时按体重口服，间隔 4–6 小时，24 小时不超过 4 次"),
                ("YP-1004", 1, "口服，每日 1 次，连服 3 日（餐前 1 小时或餐后 2 小时）"),
                ("YP-1003", 1, "每晚睡前嚼服 1 片（4mg），遵医嘱疗程使用"),
            ],
        },
        "tongji_chronic": {
            "rx_no": "TJ-OP-20261128-0892",
            "hospital_name": "华中科技大学同济医学院附属同济医院",
            "department": "内分泌内科门诊",
            "diagnosis": "2型糖尿病；原发性高血压",
            "rx_date": "2026-11-28",
            "age_group": "老年",
            "items": [
                ("YP-1010", 2, "早、晚餐前 30 分钟皮下注射，未开封须 2–8℃ 冷藏保存"),
                ("YP-1011", 2, "随餐口服，每次 0.5g，每日 2 次，监测空腹及餐后血糖"),
                ("YP-1014", 1, "口服，每次 5mg，每日 1 次，固定时间服药并监测血压"),
            ],
        },
    }
    preset = rx_presets[sample]
    parsed_items = []
    for drug_id, qty, sig in preset["items"]:
        detail = analytics.get_monograph_detail(drug_id)
        parsed_items.append(
            {
                "drug": detail["master"],
                "qty": qty,
                "sig": sig,
                "brief_card": _miniapp_brief_card(detail),
            }
        )
    clean_file = filename.strip()[:80]
    note = (
        f"已识别上传处方「{clean_file}」中的 {len(parsed_items)} 个药品，请勾选需要登记或咨询的品规。"
        if clean_file
        else f"已解析「{preset['hospital_name']}」处方笺中的 {len(parsed_items)} 个标准品规，请按需勾选。"
    )
    return {
        "sample": sample,
        "source_channel": "拍处方解析",
        "rx_no": preset["rx_no"],
        "hospital_name": preset["hospital_name"],
        "department": preset["department"],
        "diagnosis": preset["diagnosis"],
        "rx_date": preset["rx_date"],
        "age_group": preset["age_group"],
        "note": note,
        "items": parsed_items,
    }


@app.get("/api/miniapp/ddi-highlights")
def miniapp_ddi_highlights():
    """返回 AI 数智人药师 DDI 相互作用重点警示清单，供小程序「相互作用」快捷核查。"""
    with get_conn() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                "SELECT id, drug_a_common, drug_b_common, risk_level, detail, monograph_basis, source_hospital "
                "FROM drug_interactions ORDER BY CASE risk_level WHEN '禁用' THEN 1 WHEN '重度' THEN 2 WHEN '监测治疗' THEN 3 ELSE 4 END, id"
            )
        ]
    return {"items": rows}


def _match_drugs_in_question(question: str) -> list[dict[str, Any]]:
    q_low = question.lower()
    drugs = analytics.list_drugs()
    alias_map: list[tuple[str, str]] = [
        ("盐酸二甲双胍缓释片", "YP-1012"),
        ("二甲双胍缓释片", "YP-1012"),
        ("格华止xr", "YP-1012"),
        ("盐酸二甲双胍片0.25", "YP-1013"),
        ("盐酸二甲双胍片", "YP-1011"),
        ("二甲双胍", "YP-1011"),
        ("格华止", "YP-1011"),
        ("布洛芬混悬液", "YP-1001"),
        ("布洛芬", "YP-1001"),
        ("美林", "YP-1001"),
        ("对乙酰氨基酚", "YP-1002"),
        ("泰诺林", "YP-1002"),
        ("孟鲁司特", "YP-1003"),
        ("顺尔宁", "YP-1003"),
        ("阿奇霉素", "YP-1004"),
        ("希舒美", "YP-1004"),
        ("头孢克肟", "YP-1005"),
        ("世福素", "YP-1005"),
        ("头孢", "YP-1005"),
        ("沙丁胺醇", "YP-1006"),
        ("万托林", "YP-1006"),
        ("连花清瘟", "YP-1007"),
        ("小儿豉翘", "YP-1008"),
        ("豉翘", "YP-1008"),
        ("氨酚黄那敏", "YP-1009"),
        ("护彤", "YP-1009"),
        ("诺和灵", "YP-1010"),
        ("胰岛素", "YP-1010"),
        ("氨氯地平", "YP-1014"),
        ("络活喜", "YP-1014"),
        ("硝苯地平", "YP-1015"),
        ("拜新同", "YP-1015"),
        ("降压药", "YP-1014"),
        ("苯溴马隆", "YP-1016"),
        ("立加利仙", "YP-1016"),
        ("华法林", "YP-1017"),
        ("阿莫西林", "YP-1018"),
        ("阿莫仙", "YP-1018"),
    ]
    by_id = {d["std_drug_id"]: d for d in drugs}
    matched_ids: list[str] = []
    # 先匹配较长的药名/别名，避免“二甲双胍”误吞“二甲双胍缓释片”
    for kw, did in sorted(alias_map, key=lambda x: len(x[0]), reverse=True):
        if kw in q_low and did in by_id and did not in matched_ids:
            # 防止同时命中 YP-1012 和 YP-1011
            if did == "YP-1011" and "YP-1012" in matched_ids and "普通片" not in q_low:
                continue
            matched_ids.append(did)
    for d in drugs:
        if d["std_drug_id"] in matched_ids:
            continue
        if d["common_name"].lower() in q_low or (d.get("trade_name") and d["trade_name"].lower() in q_low):
            matched_ids.append(d["std_drug_id"])
    return [by_id[i] for i in matched_ids]


@app.post("/api/miniapp/pharmacist-ask")
def miniapp_pharmacist_ask(body: MiniappPharmacistAsk):
    """患者端 AI 数智人药师问药接口：严格基于 37 字段结构化说明书与 DDI 库即时作答。"""
    q = body.question.strip()
    detail = None
    matched_list: list[dict[str, Any]] = []

    if body.std_drug_id:
        try:
            detail = analytics.get_monograph_detail(body.std_drug_id)
        except ValueError as exc:
            raise HTTPException(404, str(exc)) from None
    else:
        matched_list = _match_drugs_in_question(q)
        if matched_list:
            detail = analytics.get_monograph_detail(matched_list[0]["std_drug_id"])

    # 多药联用咨询（例如“布洛芬和头孢能一起吃吗？” / “泰诺林和护彤能一起吃吗？”）
    if not body.std_drug_id and len(matched_list) >= 2 and any(
        k in q for k in ("一起", "联用", "合用", "同时", "相互作用", "冲突")
    ):
        a, b = matched_list[0], matched_list[1]
        with get_conn() as conn:
            pair_rules = [
                dict(r)
                for r in conn.execute(
                    """SELECT * FROM drug_interactions
                       WHERE (drug_a_common=? AND drug_b_common=?) OR (drug_a_common=? AND drug_b_common=?)""",
                    (a["common_name"], b["common_name"], b["common_name"], a["common_name"]),
                )
            ]
        name_a = f"{a['trade_name']}·{a['common_name']}" if a.get("trade_name") else a["common_name"]
        name_b = f"{b['trade_name']}·{b['common_name']}" if b.get("trade_name") else b["common_name"]
        if pair_rules:
            rule = pair_rules[0]
            sections = [
                {
                    "title": f"相互作用分级：{rule['risk_level']}",
                    "content": rule["detail"],
                },
                {
                    "title": "安全建议",
                    "content": "请勿自行合并使用。若正在同时使用上述药品，请先联系开方医师或医院药师复核用药方案。",
                },
            ]
            citations = [f"{rule['monograph_basis']}（{rule['source_hospital']}）"]
        else:
            det_a = analytics.get_monograph_detail(a["std_drug_id"])
            det_b = analytics.get_monograph_detail(b["std_drug_id"])
            fmap_a = {f["key"]: f["value"] for f in det_a["fields_37"]}
            fmap_b = {f["key"]: f["value"] for f in det_b["fields_37"]}
            sections = [
                {
                    "title": "核查结论",
                    "content": f"经核查 AI 数智人药师 DDI 库，暂未检出「{name_a}」与「{name_b}」的禁忌级相互作用；若均由医师针对本次病情开具，一般可在医师指导下错开时段服用。",
                },
                {
                    "title": "联用注意要点",
                    "content": f"1）{a['common_name']}：{fmap_a.get('warnings') or fmap_a.get('precaution') or '请遵医嘱按剂量使用。'}\n2）{b['common_name']}：{fmap_b.get('warnings') or fmap_b.get('precaution') or '请按疗程规范使用。'}",
                },
            ]
            citations = [
                f"《{a['common_name']}》说明书（修订 {a['amend_date']}）",
                f"《{b['common_name']}》说明书（修订 {b['amend_date']}）",
            ]
        return {
            "answer": "\n".join(f"{s['title']}：{s['content']}" for s in sections),
            "sections": sections,
            "drug": a,
            "citations": citations,
            "ddi_alerts": pair_rules,
            "followups": [
                f"{a['common_name']}常规用法用量是什么？",
                f"{b['common_name']}有哪些注意事项？",
                "服用抗菌药期间可以喝酒吗？",
            ],
        }

    if not detail:
        sections = [
            {
                "title": "先选定具体药品，回答更准确",
                "content": "不同厂家、剂型和规格的用法用量差别较大。您可以点击上方「药盒识别」「处方识别」「条码识别」或「药品查询」选定药品，我再对照 37 字段官方说明书为您逐项解答。",
            }
        ]
        return {
            "answer": sections[0]["content"],
            "sections": sections,
            "drug": None,
            "citations": ["AI 数智人药师知识库 v3.1.26（当前已接入 19 个试点常用标准品规）"],
            "ddi_alerts": [],
            "followups": [
                "服用头孢克肟颗粒后可以喝酒吗？",
                "盐酸二甲双胍缓释片饭前吃还是饭后吃？",
                "降压药应该早上吃还是晚上吃？",
            ],
        }

    m = detail["master"]
    fmap = {f["key"]: f["value"] for f in detail["fields_37"]}
    ddi_rules = detail.get("ddi_rules") or []
    drug_label = f"{m['trade_name']} · {m['common_name']}" if m.get("trade_name") else m["common_name"]
    amend = m["amend_date"]

    sections: list[dict[str, str]] = []
    citations: list[str] = []

    if any(k in q for k in ("酒", "饮酒", "啤酒", "白酒", "酒精")):
        warn_txt = fmap.get("warnings") or fmap.get("precaution") or ""
        if "头孢" in m["common_name"]:
            sections.append(
                {
                    "title": "不建议饮酒",
                    "content": f"服用「{drug_label}」等头孢类抗菌药期间及停药后至少 7 天内应避免饮酒及含酒精饮品/食品，以防双硫仑样反应或加重肝肾与胃肠负担。",
                }
            )
        else:
            sections.append(
                {
                    "title": "用药期间避免饮酒",
                    "content": f"使用「{drug_label}」期间建议戒酒，避免酒精影响药效、加重胃肠道刺激、低血糖或肝肾损伤风险。",
                }
            )
        if warn_txt:
            sections.append({"title": "说明书注意事项", "content": warn_txt})
        citations.append(f"《{m['common_name']}》说明书 · 注意事项与警示语（修订 {amend}）")
    elif any(k in q for k in ("忘记", "漏服", "漏吃", "漏打", "忘了")):
        if m["storage_mode"] == "cold_chain" or "注射" in m["dose_form"]:
            tip = "若不慎漏打胰岛素，切勿在下次加倍补打，以免诱发严重低血糖。请先测指尖血糖，并按开方医师或药师制定的补救方案处理。"
        else:
            tip = "想起时若距离下一次正常服药时间还较远，可按常规单次剂量补服；若已临近下一次服药时间，请直接跳过漏服的这一次，切勿一次服用双倍剂量。"
        sections.append({"title": "漏服处理原则", "content": tip})
        if fmap.get("dosage"):
            sections.append({"title": "常规用法用量参考", "content": fmap["dosage"]})
        if fmap.get("overUse"):
            sections.append({"title": "过量提醒", "content": fmap["overUse"]})
        citations.append(f"《{m['common_name']}》说明书 · 用法用量与药物过量（修订 {amend}）")
    elif any(k in q for k in ("适应症", "病症", "治什么", "治疗", "主治", "高血压", "发烧", "退热")):
        sections.append(
            {
                "title": detail["display_indication_label"],
                "content": fmap.get("indication") or "请以药品包装内说明书适应症栏目为准。",
            }
        )
        if fmap.get("contraindication"):
            sections.append({"title": "禁忌提醒", "content": fmap["contraindication"]})
        citations.append(f"《{m['common_name']}》说明书 · {detail['display_indication_label']}（修订 {amend}）")
    elif any(k in q for k in ("用法", "用量", "怎么吃", "怎么用", "饭前", "饭后", "早上", "晚上", "多久", "剂量")):
        sections.append(
            {
                "title": "常规用法用量",
                "content": fmap.get("dosage") or "请遵医嘱按药品说明书规格服用。",
            }
        )
        tips = []
        if m["release_type"] == "缓控释制剂":
            tips.append("本品为缓控释制剂，须整片吞服，切勿掰开、压碎或咀嚼。")
        if "氨氯地平" in m["common_name"] or "硝苯地平" in m["common_name"]:
            tips.append("长效降压药建议每日固定时间服药，一般多在晨起服用；若夜间血压偏高需调整时间，请先咨询医师。")
        if "二甲双胍" in m["common_name"]:
            tips.append("建议随餐或餐后立即服用，可明显减少恶心、腹泻等胃肠道不适。")
        if m["storage_mode"] == "cold_chain":
            tips.append(f"储存要求：{fmap.get('storage') or m['storage_note']}。")
        if fmap.get("warnings"):
            tips.append(fmap["warnings"])
        if tips:
            sections.append({"title": "药师服用要点", "content": " ".join(tips)})
        citations.append(f"《{m['common_name']}》说明书 · 用法用量（修订 {amend}）")
    elif any(k in q for k in ("不良反应", "副作用", "拉肚子", "头晕", "过敏")):
        sections.append(
            {
                "title": "常见不良反应",
                "content": fmap.get("adverseReaction") or "请参考说明书不良反应栏目；如出现皮疹、呼吸困难等过敏表现请立即停药就医。",
            }
        )
        if fmap.get("precaution"):
            sections.append({"title": "监护提示", "content": fmap["precaution"]})
        citations.append(f"《{m['common_name']}》说明书 · 不良反应（修订 {amend}）")
    elif any(k in q for k in ("保存", "储存", "冷藏", "冷链", "冰箱", "开封", "过期", "效期")):
        sections.append(
            {
                "title": "贮藏与效期标准",
                "content": f"{fmap.get('storage') or m['storage_note']}。{('有效期：' + fmap['expireDate']) if fmap.get('expireDate') else ''}",
            }
        )
        if m["storage_mode"] == "cold_chain":
            sections.append(
                {
                    "title": "冷链核查红线",
                    "content": "未开封须全程 2–8℃ 冷藏，严禁冷冻；若发现药液结冰、絮状物或变色，严禁继续注射。",
                }
            )
        citations.append(f"《{m['common_name']}》说明书 · 贮藏（修订 {amend}）")
    elif any(k in q for k in ("儿童", "小孩", "宝宝", "孕妇", "哺乳", "老人", "老年")):
        pop_blocks = []
        if any(k in q for k in ("儿童", "小孩", "宝宝")):
            pop_blocks.append(("儿童用药", fmap.get("warningsChildren") or detail["population_fallback_note"] or "请遵儿科医师按体重核定剂量。"))
        if any(k in q for k in ("孕妇", "哺乳")):
            pop_blocks.append(("孕妇及哺乳期用药", fmap.get("warningsPregnancy") or "使用前请由产科医师及药师权衡获益与风险。"))
        if any(k in q for k in ("老人", "老年")):
            pop_blocks.append(("老年用药", fmap.get("warningsOlder") or "老年患者请结合肝肾功能及合并用药遵医嘱调整。"))
        for title, content in pop_blocks:
            sections.append({"title": title, "content": content})
        citations.append(f"《{m['common_name']}》说明书 · 特殊人群用药（修订 {amend}）")
    elif any(k in q for k in ("相互作用", "一起吃", "联用", "冲突", "禁忌", "注意")):
        if ddi_rules:
            ddi_lines = [f"【{r['risk_level']}】与 {r['drug_b_common'] if r['drug_a_common'] == m['common_name'] else r['drug_a_common']}：{r['detail']}" for r in ddi_rules]
            sections.append({"title": "重点相互作用警示（DDI 库）", "content": "\n".join(ddi_lines)})
        if fmap.get("interaction"):
            sections.append({"title": "说明书相互作用", "content": fmap["interaction"]})
        if fmap.get("contraindication"):
            sections.append({"title": "禁忌", "content": fmap["contraindication"]})
        citations.append(f"《{m['common_name']}》说明书 · 相互作用与禁忌（修订 {amend}）")
    else:
        sections.append({"title": detail["display_indication_label"], "content": fmap.get("indication") or "—"})
        sections.append({"title": "常规用法用量", "content": fmap.get("dosage") or "—"})
        if fmap.get("warnings") or fmap.get("contraindication"):
            sections.append({"title": "重点警示与禁忌", "content": fmap.get("warnings") or fmap.get("contraindication")})
        citations.append(f"《{m['common_name']}》37 字段结构化说明书（修订 {amend}）")

    return {
        "answer": "\n".join(f"{s['title']}：{s['content']}" for s in sections),
        "sections": sections,
        "drug": m,
        "citations": citations,
        "ddi_alerts": ddi_rules,
        "followups": [
            "该药适用于哪些病症？",
            "该药常规的用法用量？",
            "忘记用药怎么办？",
        ],
    }


@app.get("/api/shortages")
def get_shortages(
    scope: str | None = None,
    month: str = "",
    status: str = "",
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        items = analytics.list_patient_shortages(target_scope, month=month, status=status)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"scope": target_scope, "items": items}


def patient_owner(req: Request, response: Response) -> str:
    token = req.cookies.get("dsh_patient_receipt", "")
    if len(token) != 64:
        token = secrets.token_hex(32)
        response.set_cookie("dsh_patient_receipt", token, httponly=True, samesite="strict", path="/api/miniapp")
    return hashlib.sha256(token.encode()).hexdigest()


def _patient_receipt(row: dict) -> dict:
    fields = ("id", "request_no", "std_org_id", "dept_name", "std_drug_id", "common_name", "trade_name", "pkg_spec", "image_url",
              "requested_qty", "requested_unit",
              "source_channel", "created_at", "status", "resolution_note")
    return {key: row[key] for key in fields}


@app.get("/api/miniapp/shortages")
def patient_progress(org_id: str, owner: str = Depends(patient_owner)):
    try:
        rows = analytics.list_patient_shortages(org_id, owner_hash=owner)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"items": [_patient_receipt(row) for row in rows]}


@app.post("/api/miniapp/shortages", status_code=201)
def submit_patient_shortage(body: PatientShortageCreate, owner: str = Depends(patient_owner)):
    try:
        created = analytics.create_patient_shortage(
            std_org_id=body.std_org_id,
            std_drug_id=body.std_drug_id,
            patient_alias=body.patient_alias,
            age_group=body.age_group,
            source_channel=body.source_channel,
            requested_qty=body.requested_qty,
            expected_date=body.expected_date,
            owner_hash=owner,
            contact_phone=body.contact_phone.get_secret_value(),
            client_request_id=str(body.client_request_id) if body.client_request_id else "",
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": _patient_receipt(created)}


@app.get("/api/shortages/{req_id}/contact")
def patient_callback_number(req_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    if actor_ctx["portal_type"] != "hospital" or actor_ctx["role_id"] != "hospital_pharmacist":
        raise HTTPException(403, "仅登记医院的审批药师可查看回电号码。")
    require_permission(actor_ctx, "approve_shortage", category="shortage", action="查看回电号码", target=req_id)
    with get_conn() as conn:
        row = conn.execute(
            """SELECT c.phone FROM patient_shortage_requests r
               LEFT JOIN patient_shortage_contacts c ON c.request_id=r.id
               WHERE r.id=? AND r.std_org_id=?""", (req_id, actor_ctx["scope"]),
        ).fetchone()
        if not row:
            raise HTTPException(404, "本院没有这笔登记。")
        ops_service.record_audit_log(connection=conn, actor_ctx=actor_ctx, category="shortage",
                                     action="查看回电号码", target=req_id)
        return {"phone": row["phone"]}


@app.patch("/api/shortages/{req_id}")
def resolve_patient_shortage(
    req_id: str,
    body: ShortageUpdate,
    scope: str | None = None,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    target_scope = staff_scope(str(actor_ctx["scope"]), scope)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action="核查与批准缺药处置",
        target=req_id,
    )
    try:
        updated = analytics.update_patient_shortage(
            req_id,
            scope=target_scope,
            verify_type=body.verify_type,
            status=body.status,
            resolution_note=body.resolution_note,
            alternative_drug_id=body.alternative_drug_id,
            pharmacist_reviewed=body.pharmacist_reviewed,
            actor_ctx=actor_ctx,
        )
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None
    return {"item": updated}


@app.get("/api/surplus")
def get_surplus_reports(
    scope: str | None = None,
    month: str = "",
    document_type: str = "",
    state: str = "",
    actor: str = Depends(overview_actor),
):
    """查询云药房 2.4 医疗机构余缺药品登记台账（积压/短缺，与患者登记独立建账）。"""
    target_scope = staff_scope(actor, scope)
    try:
        items = analytics.list_surplus_reports(
            target_scope,
            month=month,
            document_type=document_type,
            state=state,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    summary = {
        "total": len(items),
        "shortage_count": sum(1 for r in items if r["document_type"] == "2"),
        "surplus_count": sum(1 for r in items if r["document_type"] == "1"),
        "active_count": sum(1 for r in items if r["state"] in ("0", "1", "2", "4")),
    }
    return {"scope": target_scope, "summary": summary, "items": items}


@app.post("/api/surplus", status_code=201)
def create_surplus_report(
    body: SurplusReportCreate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """医院内部登记云药房 2.4 余缺药品（同时支持短缺=2 与积压余量=1）。"""
    target_scope = staff_scope(str(actor_ctx["scope"]), body.std_org_id)
    if target_scope == PROVINCE_SCOPE or target_scope.startswith("YGT_"):
        raise HTTPException(422, "余缺登记须指定具体医疗机构。")
    doc_label = analytics.SURPLUS_DOC_TYPES.get(body.document_type, body.document_type)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action=f"登记院内余缺（{doc_label}）",
        target=f"{target_scope} · {body.std_drug_id}",
    )
    try:
        created = analytics.create_surplus_report(
            std_org_id=target_scope,
            std_drug_id=body.std_drug_id,
            document_type=body.document_type,
            report_quantity=body.report_quantity,
            batch_no=body.batch_no,
            expire_date=body.expire_date,
            contact_person=body.contact_person,
            contact_phone=body.contact_phone,
            state=body.state,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="shortage",
        action=f"登记院内余缺（{doc_label}）",
        target=f"{created.get('apply_no') or created['id']} · {created.get('common_name') or ''}".strip(" ·"),
        result="success",
        detail={
            "scope": target_scope,
            "document_type": body.document_type,
            "report_quantity": body.report_quantity,
            "state": created.get("state"),
        },
    )
    return {"item": created}


@app.patch("/api/surplus/{surplus_id}")
def update_surplus_state(
    surplus_id: str,
    body: SurplusStateUpdate,
    scope: str | None = None,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """更新医院内部余缺登记单状态（上报、撤单、办结等）。"""
    target_scope = staff_scope(str(actor_ctx["scope"]), scope)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action="更新余缺登记状态",
        target=surplus_id,
    )
    try:
        updated = analytics.update_surplus_report_state(
            surplus_id,
            scope=target_scope,
            state=body.state,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="shortage",
        action="更新余缺登记状态",
        target=f"{updated.get('apply_no') or surplus_id} · {updated.get('common_name') or ''}".strip(" ·"),
        result="success",
        detail={
            "scope": target_scope,
            "state": body.state,
            "state_label": updated.get("state_label"),
        },
    )
    return {"item": updated}


# ---------------- Inventory Forecast, Matching & Overview APIs ----------------


@app.get("/api/overview")
def overview(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.build_monthly_facts(target_scope, month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/inventory")
def inventory_forecast(
    scope: str | None = None,
    month: str = "",
    query: str = "",
    risk_filter: str = "",
    category: str = "",
    scenario: str = "baseline",
    surge_pct: int | None = None,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        as_of = analytics.month_bounds(month)[1] if month.strip() else analytics.SNAPSHOT_DATE
        return analytics.get_inventory_and_forecast(
            target_scope,
            query=query,
            risk_filter=risk_filter,
            category=category,
            as_of=as_of,
            scenario=scenario,
            surge_pct=surge_pct,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/matching")
def surplus_matching(scope: str | None = None, actor: str = Depends(overview_actor), month: str = DEFAULT_MONTH,
                     scenario: str = "baseline", surge_pct: int | None = None, drug_id: str = ""):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.get_surplus_matching(target_scope, as_of=analytics.month_bounds(month)[1],
                                              scenario=scenario, surge_pct=surge_pct, drug_id=drug_id)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


# ---------------- 药事智能体 DSH SSE Streaming Chat, Attachments, Threads & Office Reports ----------------


@app.post("/api/agent/attachments", status_code=201)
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


@app.get("/api/agent/attachments/{attachment_id}")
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


@app.get("/api/agent/attachments/{attachment_id}/preview/{page}")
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


@app.get("/api/agent/threads")
def list_agent_threads(
    scope: str | None = None,
    month: str = "",
    portal: str = "",
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    return {"items": report_service.list_threads(target_scope, month=month, portal=portal)}


@app.post("/api/agent/threads/sync")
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


@app.delete("/api/agent/threads/{thread_id}")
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


@app.post("/api/agent/chat/stream")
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
        prompt = (f"上轮问题：{previous['question']}\n上轮回答：{previous['answer'][:4000]}\n"
                  f"本轮问题：{clean_question}")

    run_id = secrets.token_hex(16)
    ev_q: queue.Queue[dict[str, Any] | None] = queue.Queue()
    collected_tool_events: list[dict[str, Any]] = []

    def emit_and_record(ev: dict[str, Any]) -> None:
        if ev.get("type") == "tool_result":
            collected_tool_events.append(ev)
        ev_q.put(ev)

    def worker():
        try:
            inspect_target = getattr(run_workbuddy_chat, "side_effect", None)
            if not callable(inspect_target):
                inspect_target = run_workbuddy_chat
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

            res = run_workbuddy_chat(
                target_scope,
                prompt,
                skill_hint=body.skill_hint,
                month=body.month,
                on_event=emit_and_record,
                **chat_kwargs,
            )
            res["question"] = clean_question
            res["thread_id"] = thread_id
            if "attachments" not in res:
                res["attachments"] = [a["public"] for a in resolved_attachments]
            if "reasoning_effort" not in res:
                res["reasoning_effort"] = eff_effort or ""
            facts = res.pop("_facts")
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
            err_msg = friendly_agent_error(exc)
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


@app.get("/api/reports")
def list_reports(scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    return {"items": report_service.list_reports(target_scope)}


@app.post("/api/reports", status_code=202)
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
    if monthly_sk is not None and (not monthly_sk["enabled"] or (target_portal and target_portal not in monthly_sk["allowed_portals"])):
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


@app.post("/api/reports/topic-brief", status_code=201)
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


@app.get("/api/reports/{job_id}")
def get_report_detail(job_id: str, scope: str | None = None, actor: str = Depends(overview_actor)):
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    return row


@app.get("/api/reports/{job_id}/word")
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


@app.get("/api/reports/{job_id}/pdf")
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


@app.get("/api/reports/{job_id}/preview")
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


@app.get("/api/reports/{job_id}/preview/{page_index}")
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


@app.get("/api/samples")
def list_samples(actor: str = Depends(overview_actor)):
    root = report_service.SAMPLES_DIR
    allowed = _sample_names(actor)

    def describe(folder, base_url):
        manifest = json.loads((folder / report_service.SAMPLE_MANIFEST).read_text())
        return {
            "snapshot_id": manifest["snapshot_id"], "as_of": manifest.get("as_of"),
            "source": manifest.get("source", "按所存事实快照生成"),
            "items": [
                {"filename": name, "size_kb": round((folder / name).stat().st_size / 1024, 1),
                 "snapshot_id": manifest["snapshot_id"], "sha256": manifest["files"][name],
                 "download_url": f"{base_url}/{name}"}
                for name in allowed if name in manifest["files"]
            ],
        }

    with report_service.sample_lock(shared=True):
        result = describe(root, "/api/samples")
        result["history"] = [
            describe(folder, f"/api/samples/history/{sid}") for sid, folder in report_service.sample_history().items()
            if sid != result["snapshot_id"] and allowed
        ]
    return result


@app.get("/api/samples/{filename}/pdf")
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


@app.get("/api/samples/{filename}/preview")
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


@app.get("/api/samples/{filename}/preview/{page_index}")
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


@app.get("/api/samples/history/{snapshot_id}/{filename}")
@app.get("/api/samples/{filename}")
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
    return FileResponse(root / filename, filename=filename,
                        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document")


# ---------------- Operations & Governance Admin APIs ----------------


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


@app.get("/api/admin/overview")
def admin_overview(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    _require_any_admin_perm(actor_ctx, "/api/admin/overview")
    return ops_service.get_ops_overview()


@app.get("/api/admin/accounts")
def admin_list_accounts(
    scope_id: str = "",
    role_id: str = "",
    status: str = "",
    query: str = "",
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    require_permission(actor_ctx, "manage_accounts", category="account", action="查询账号列表", target="ops_accounts")
    return {"items": ops_service.list_accounts(scope_id=scope_id, role_id=role_id, status=status, query=query)}


@app.post("/api/admin/accounts", status_code=201)
def admin_create_account(body: AdminAccountCreate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.patch("/api/admin/accounts/{account_id}")
def admin_update_account(
    account_id: str,
    body: AdminAccountUpdate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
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


@app.delete("/api/admin/accounts/{account_id}")
def admin_delete_account(account_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_accounts", category="account", action="删除账号", target=account_id)
    try:
        ops_service.delete_account(account_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"ok": True}


@app.get("/api/admin/roles")
def admin_list_roles(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_accounts", category="role", action="查询角色权限矩阵", target="ops_roles")
    return {
        "items": ops_service.list_roles(),
        "permission_catalog": list(ops_service.ALL_PERMISSIONS),
    }


@app.patch("/api/admin/roles/{role_id}")
def admin_update_role(role_id: str, body: AdminRoleUpdate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.get("/api/admin/orgs")
def admin_list_orgs(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_accounts", category="org", action="查询机构三源映射", target="orgs")
    return {"items": ops_service.list_orgs_mapping()}


@app.patch("/api/admin/orgs/{std_org_id}")
def admin_update_org(std_org_id: str, body: AdminOrgUpdate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.get("/api/admin/skills")
def admin_list_skills(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="查询技能列表", target="ops_skills")
    return {
        "items": ops_service.list_skills(),
        "mcp_tools": list(ops_service.MCP_TOOL_CATALOG),
    }


@app.post("/api/admin/skills", status_code=201)
def admin_create_skill(body: AdminSkillCreate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.patch("/api/admin/skills/{skill_id}")
def admin_update_skill(skill_id: str, body: AdminSkillUpdate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.post("/api/admin/skills/{skill_id}/reset")
def admin_reset_skill(skill_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="恢复技能默认配置", target=skill_id)
    try:
        item = ops_service.reset_builtin_skill(skill_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": item}


@app.delete("/api/admin/skills/{skill_id}")
def admin_delete_skill(skill_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="skill", action="删除自定义技能", target=skill_id)
    try:
        ops_service.delete_skill(skill_id, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"ok": True}


@app.get("/api/admin/runtime")
def admin_get_runtime(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="查看模型配置", target="ops_runtime")
    return ops_service.get_runtime_config_public()


@app.patch("/api/admin/runtime")
def admin_update_runtime(body: AdminRuntimeUpdate, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.get("/api/admin/office/status")
def admin_office_status(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="查看本地 Office 引擎状态", target="office_engine")
    return office_service.get_office_status()


@app.post("/api/admin/office/install")
def admin_office_install(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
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


@app.put("/api/admin/runtime/secret")
def admin_update_runtime_secret(
    body: AdminRuntimeSecretUpdate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="配置模型密钥", target="llm_secrets")
    try:
        return ops_service.update_runtime_secret(api_key=body.api_key, actor_ctx=actor_ctx)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.delete("/api/admin/runtime/secret")
def admin_clear_runtime_secret(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="清除运营后台模型密钥", target="llm_secrets")
    return ops_service.clear_runtime_secret(actor_ctx=actor_ctx)


@app.post("/api/admin/runtime/test")
def admin_test_runtime(actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    require_permission(actor_ctx, "manage_skills", category="runtime", action="执行模型连通性检测", target="ops_runtime")
    return ops_service.test_runtime_connectivity(actor_ctx)


@app.get("/api/admin/audit-logs")
def admin_audit_logs(
    category: str = "",
    result: str = "",
    query: str = "",
    limit: int = Query(default=120, ge=1, le=300),
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    require_permission(actor_ctx, "view_audit_log", category="system", action="查询审计日志", target="ops_audit_logs")
    return {"items": ops_service.list_audit_logs(category=category, result=result, query=query, limit=limit)}


# ---------------- SPA Frontend Serving ----------------


@app.get("/")
@app.get("/miniapp")
@app.get("/hospital")
@app.get("/commission")
@app.get("/admin")
def spa_entry():
    index = STATIC_DIR / "index.html"
    if index.is_file():
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"service": "pharmacy-dsh-workbench", "note": "前端尚未构建，请运行 npm run build --prefix frontend"})


if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
