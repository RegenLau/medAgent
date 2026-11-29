"""FastAPI 后端主入口：三端 Web 工作台 API + 药事智能体 DSH SSE 流式接口 + 红头 Word 下载。"""

from __future__ import annotations

import asyncio
import fcntl
import hashlib
import hmac
import json
import queue
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import analytics, report_service
from .config import (
    DATA_DIR,
    DEFAULT_MONTH,
    MONTHS,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    REDHEAD_TITLE,
    SNAPSHOT_DATE,
    STATIC_DIR,
    get_llm_settings,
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


def _sign(identity: str) -> str:
    mac = hmac.new(SIGNING_KEY, identity.encode(), hashlib.sha256).hexdigest()
    return f"{identity}.{mac}"


def _valid_identities() -> set[str]:
    orgs = analytics.list_orgs()
    return {PROVINCE_SCOPE, *{o["std_org_id"] for o in orgs}, *{o["ygt_id"] for o in orgs}}


def current_actor(req: Request) -> str:
    raw = req.headers.get("x-dsh-session", req.cookies.get(COOKIE_NAME, ""))
    identity = raw.partition(".")[0]
    if identity and identity in _valid_identities() and secrets.compare_digest(raw.encode(), _sign(identity).encode()):
        return identity
    return "patient"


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
    scope: str


class PatientShortageCreate(BaseModel):
    std_org_id: str
    std_drug_id: str
    patient_alias: str = Field(default="李**", max_length=20)
    age_group: Literal["儿童", "成人", "老年"]
    source_channel: Literal["拍药盒OCR", "扫69码", "搜索选药", "处方码识别"] = "拍药盒OCR"
    requested_qty: int = Field(default=1, ge=1, le=20)
    expected_date: str = "2026-11-30"


class ShortageUpdate(BaseModel):
    verify_type: Literal["待核实", "临时断货", "院内未配备", "规格不符"]
    status: Literal["待核实", "处理中", "已满足", "未解决"]
    resolution_note: str = Field(default="", max_length=300)
    alternative_drug_id: str = ""
    pharmacist_reviewed: bool = True


class MonthlyReportCreate(BaseModel):
    scope: str | None = None
    month: str = DEFAULT_MONTH
    template_type: Literal["provincial_monthly", "hospital_monthly"] = "provincial_monthly"


class AgentChatRequest(BaseModel):
    previous_turn_id: str = ""
    scope: str | None = None
    month: str = DEFAULT_MONTH
    skill_hint: str = "adhoc-topic-report"
    question: str = Field(min_length=2, max_length=600)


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
def bootstrap(actor: str = Depends(current_actor)):
    orgs = analytics.list_orgs()
    llm = get_llm_settings()
    return {
        "current_scope": actor,
        "province": {"id": PROVINCE_SCOPE, "name": PROVINCE_NAME, "redhead_title": REDHEAD_TITLE},
        "orgs": orgs,
        "months": MONTHS,
        "default_month": DEFAULT_MONTH,
        "snapshot_date": SNAPSHOT_DATE,
        "privacy_notice": "审方明细 idCardNo 已执行不可逆脱敏，仅留年龄段与性别",
        "llm": {
            "key_configured": llm["key_configured"],
            "model": llm["model"],
            "deployment_mode": llm["deployment_mode"],
        },
        "dsh_skills": [
            {"id": "adhoc-topic-report", "name": "领导专题问数", "prompt": "分析 11 月试点医共体儿科呼吸道与退热用药的缺药、处方趋势，以及可跨院调剂的余量情况。"},
            {"id": "shortage-substitution", "name": "缺药替代安全核查", "prompt": "鹤峰中心医院布洛芬混悬液告急、隽水镇社区卫生服务中心二甲双胍0.5g零库存，请结合37字段说明书和DDI库给出带合规红线的临床备选参考。"},
            {"id": "restock-dispatch", "name": "备药与余缺调剂方案", "prompt": "起草一份未来14天高危品规备药与跨院余缺调剂建议单，重点标注预混胰岛素冷链核查与临期批次优先消化。"},
            {"id": "audit-evidence", "name": "审方警示证据复核", "prompt": "复核 11 月审方中心高风险警示，逐条列出涉及药品、频次以及 AI 数智人药师 37 字段说明书原文条款。"},
            {"id": "data-quality-check", "name": "出稿前数据质量体检", "prompt": "对 11 月云药房 6 表与审方 2 表执行全面数据质量体检，查出假医保码和审方自报率值偏差并给整改建议。"},
        ],
    }


@app.post("/api/session")
def set_session(body: SessionSelect, response: Response):
    if body.scope not in _valid_identities():
        raise HTTPException(422, "所选演示身份范围无效。")
    response.set_cookie(COOKIE_NAME, _sign(body.scope), httponly=True, samesite="strict")
    return {"scope": body.scope, "ticket": _sign(body.scope)}


@app.post("/api/demo/reset")
def reset_demo(actor: str = Depends(current_actor)):
    if actor != PROVINCE_SCOPE:
        raise HTTPException(403, "请在省级演示管理入口复位。")
    with DEMO_LOCK:
        with get_conn() as conn:
            busy = conn.execute("SELECT 1 FROM reports WHERE status IN ('queued','running') LIMIT 1").fetchone()
        if ACTIVE_CHATS or busy:
            raise HTTPException(409, "仍有任务正在生成，请在完成后复位。")
        counts = seed_all(force_reset=True)
        samples = report_service.generate_takeaway_samples(force=False)
    return {"ok": True, "counts": counts, "sample_count": len(samples)}


# ---------------- Drug Catalog & 37-Field Monograph APIs ----------------


@app.get("/api/drugs")
def search_drugs(query: str = "", category: str = "", drug_type: str = ""):
    return {"items": analytics.list_drugs(query=query, category=category, drug_type=drug_type)}


@app.get("/api/monographs/{std_drug_id}")
def monograph_detail(std_drug_id: str):
    try:
        return analytics.get_monograph_detail(std_drug_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


@app.get("/api/substitution/{std_drug_id}")
def substitution_card(std_drug_id: str, org_id: str = Query(default="hf_lead"), actor: str = Depends(current_actor)):
    staff_scope(actor, org_id)
    try:
        return analytics.get_shortage_substitution_check(std_drug_id, org_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


# ---------------- Miniapp Patient Shortage & Hospital Closure APIs ----------------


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
    fmap = {f["key"]: f["value"] for f in detail["fields_37"]}
    return {
        "source_channel": channel,
        "recognition_note": msg,
        "drug": detail["master"],
        "brief_card": {
            "indication_label": detail["display_indication_label"],
            "indication": fmap.get("indication", ""),
            "dosage": fmap.get("dosage", ""),
            "warnings": fmap.get("warnings", ""),
            "children": fmap.get("warningsChildren", "") or detail["population_fallback_note"],
            "storage": fmap.get("storage", ""),
            "amend_date": detail["master"]["amend_date"],
        },
    }


@app.get("/api/shortages")
def get_shortages(
    scope: str | None = None,
    month: str = "",
    status: str = "",
    actor: str = Depends(current_actor),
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


@app.get("/api/miniapp/shortages")
def patient_progress(org_id: str, owner: str = Depends(patient_owner)):
    try:
        rows = analytics.list_patient_shortages(org_id, owner_hash=owner)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    fields = ("id", "request_no", "common_name", "requested_qty", "requested_unit",
              "source_channel", "created_at", "status", "resolution_note")
    return {"items": [{key: row[key] for key in fields} for row in rows]}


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
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": created}


@app.patch("/api/shortages/{req_id}")
def resolve_patient_shortage(req_id: str, body: ShortageUpdate, scope: str | None = None, actor: str = Depends(current_actor)):
    target_scope = staff_scope(actor, scope)
    try:
        updated = analytics.update_patient_shortage(
            req_id,
            scope=target_scope,
            verify_type=body.verify_type,
            status=body.status,
            resolution_note=body.resolution_note,
            alternative_drug_id=body.alternative_drug_id,
            pharmacist_reviewed=body.pharmacist_reviewed,
        )
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None
    return {"item": updated}


# ---------------- Inventory Forecast, Matching, Audit & Overview APIs ----------------


@app.get("/api/overview")
def overview(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(current_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.build_monthly_facts(target_scope, month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/inventory")
def inventory_forecast(
    scope: str | None = None,
    query: str = "",
    risk_filter: str = "",
    category: str = "",
    actor: str = Depends(current_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.get_inventory_and_forecast(
            target_scope, query=query, risk_filter=risk_filter, category=category
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/matching")
def surplus_matching(scope: str | None = None, actor: str = Depends(current_actor), month: str = DEFAULT_MONTH):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.get_surplus_matching(target_scope, as_of=analytics.month_bounds(month)[1])
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/audit")
def prescription_audit(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(current_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.get_prescription_audit_summary(target_scope, month=month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@app.get("/api/data-quality")
def data_quality(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(current_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.run_data_quality_check(target_scope, month=month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


# ---------------- 药事智能体 DSH SSE Streaming Chat & Redhead Reports ----------------


@app.post("/api/agent/chat/stream")
async def agent_chat_stream(body: AgentChatRequest, actor: str = Depends(current_actor)):
    """药事智能体 DSH 流式问数接口（SSE 实时推送工具调用过程、核查摘要与最终结论）。"""
    target_scope = staff_scope(actor, body.scope)
    if body.month not in MONTHS:
        raise HTTPException(422, "不支持的统计月份。")

    previous = None
    if body.previous_turn_id:
        try:
            previous, _ = report_service.read_answer(body.previous_turn_id, target_scope, body.month)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
    prompt = body.question
    if previous:
        prompt = (f"上轮问题：{previous['question']}\n上轮回答：{previous['answer'][:4000]}\n"
                  f"本轮问题：{body.question}")

    run_id = secrets.token_hex(16)
    ev_q: queue.Queue[dict[str, Any] | None] = queue.Queue()

    def worker():
        try:
            res = run_workbuddy_chat(
                target_scope,
                prompt,
                skill_hint=body.skill_hint,
                month=body.month,
                on_event=lambda e: ev_q.put(e),
            )
            res["question"] = body.question
            facts = res.pop("_facts")
            res["turn_id"] = report_service.archive_answer(res, facts)
            ev_q.put({"type": "done", "result": res})
        except Exception as exc:
            ev_q.put({"type": "error", "message": friendly_agent_error(exc)})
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
def list_reports(scope: str | None = None, actor: str = Depends(current_actor)):
    target_scope = staff_scope(actor, scope)
    return {"items": report_service.list_reports(target_scope)}


@app.post("/api/reports", status_code=202)
def create_monthly_report(body: MonthlyReportCreate, req: Request, actor: str = Depends(current_actor)):
    target_scope = staff_scope(actor, body.scope)
    if body.month not in MONTHS:
        raise HTTPException(422, "不支持的统计月份。")
    if not get_llm_settings()["key_configured"]:
        raise HTTPException(409, "请先在项目根目录 .env 填写 DEEPSEEK_API_KEY 后再生成月报。")
    template = "provincial_monthly" if target_scope == PROVINCE_SCOPE else body.template_type
    with DEMO_LOCK:
        job_id, is_new = report_service.create_monthly_job(target_scope, body.month, template)
        if is_new:
            req.app.state.pool.submit(report_service.run_monthly_job, job_id)
    return {"id": job_id, "queued": is_new}


@app.post("/api/reports/topic-brief", status_code=201)
def create_topic_brief(body: TopicExportRequest, actor: str = Depends(current_actor)):
    target_scope = staff_scope(actor, body.scope)
    try:
        with DEMO_LOCK:
            return report_service.export_topic_brief(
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


@app.get("/api/reports/{job_id}")
def get_report_detail(job_id: str, scope: str | None = None, actor: str = Depends(current_actor)):
    target_scope = staff_scope(actor, scope)
    row = report_service.get_report(job_id, target_scope)
    if not row:
        raise HTTPException(404, "未找到该报告记录。")
    return row


@app.get("/api/reports/{job_id}/word")
def download_report_word(job_id: str, scope: str | None = None, actor: str = Depends(current_actor)):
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


@app.get("/api/samples")
def list_samples():
    from .config import SAMPLES_DIR

    files = sorted(SAMPLES_DIR.glob("*.docx")) if SAMPLES_DIR.is_dir() else []
    return {
        "items": [
            {"filename": f.name, "size_kb": round(f.stat().st_size / 1024, 1), "download_url": f"/api/samples/{f.name}"}
            for f in files
        ]
    }


@app.get("/api/samples/{filename}")
def download_sample(filename: str):
    from .config import SAMPLES_DIR

    if "/" in filename or "\\" in filename or not filename.endswith(".docx"):
        raise HTTPException(400, "非法文件名。")
    path = (SAMPLES_DIR / filename).resolve()
    if not path.is_file() or path.parent != SAMPLES_DIR.resolve():
        raise HTTPException(404, "样稿不存在。")
    return FileResponse(
        path,
        filename=filename,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


# ---------------- SPA Frontend Serving ----------------


@app.get("/")
@app.get("/miniapp")
@app.get("/hospital")
@app.get("/commission")
def spa_entry():
    index = STATIC_DIR / "index.html"
    if index.is_file():
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"service": "pharmacy-dsh-workbench", "note": "前端尚未构建，请运行 npm run build --prefix frontend"})


if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
