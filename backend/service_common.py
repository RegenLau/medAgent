"""双服务公共 Web 底座：安全中间件、会话签名、RBAC 鉴权、生命周期与 SPA 静态托管。

本模块刻意不导入大模型 SDK（dsh_agent）或离线 Office/报告引擎，确保缺药登记服务可独立部署于外网轻量节点。
"""

from __future__ import annotations

import fcntl
import hashlib
import hmac
import os
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Callable, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import analytics, ops_service
from .config import (
    AGENT_SERVICE_URL,
    ALLOWED_HOSTS,
    COMMISSION_ADMIN_SCOPES,
    COMMISSION_ADMIN_SCOPE_MAP,
    DATA_DIR,
    DEFAULT_MONTH,
    MONTHS,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    REDHEAD_TITLE,
    SHORTAGE_SERVICE_URL,
    SNAPSHOT_DATE,
    is_commission_scope,
)
from .seed_data import seed_all

DEMO_LOCK = threading.RLock()
ACTIVE_CHATS: set[str] = set()
COOKIE_NAME = "pharmacy_dsh_session"
ADMIN_AUTH_COOKIE = "pharmacy_dsh_admin_auth"
ADMIN_AUTH_HEADER = "x-dsh-admin-token"
ADMIN_AUTH_TTL_SECONDS = 12 * 3600
_ENV_SIGNING = os.environ.get("PHARMACY_SIGNING_KEY", "").strip()
SIGNING_KEY = _ENV_SIGNING.encode("utf-8") if _ENV_SIGNING else secrets.token_bytes(32)

_PERM_LABELS: dict[str, str] = {p["key"]: p["label"] for p in ops_service.ALL_PERMISSIONS}


class SessionSelect(BaseModel):
    scope: str | None = None
    account_id: str | None = None


def build_lifespan(
    *,
    on_init: Callable[[], None] | None = None,
    with_worker_pool: bool = False,
):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        # 仅在启动初始化阶段加短时互斥锁，初始化完成后立即释放，避免跨端口实例阻塞启动
        with (DATA_DIR / "startup_init.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                seed_all(force_reset=False)
                if on_init is not None:
                    on_init()
            finally:
                fcntl.flock(lock, fcntl.LOCK_UN)
        if with_worker_pool:
            with ThreadPoolExecutor(max_workers=2, thread_name_prefix="dsh-worker") as pool:
                app.state.pool = pool
                yield
        else:
            yield

    return lifespan


def install_security_middleware(app: FastAPI) -> None:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)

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


def issue_admin_token(username: str) -> str:
    return _sign(f"admin_auth|{username.strip()}|{int(time.time())}")


def current_admin_login(req: Request) -> str | None:
    raw = req.headers.get(ADMIN_AUTH_HEADER) or req.cookies.get(ADMIN_AUTH_COOKIE, "")
    if not raw:
        return None
    payload, sep, _ = raw.rpartition(".")
    if not sep or not payload or not secrets.compare_digest(raw.encode(), _sign(payload).encode()):
        return None
    parts = payload.split("|")
    if len(parts) != 3 or parts[0] != "admin_auth" or not parts[1]:
        return None
    try:
        issued_at = int(parts[2])
    except ValueError:
        return None
    now = int(time.time())
    if issued_at > now + 60 or now - issued_at > ADMIN_AUTH_TTL_SECONDS:
        return None
    return parts[1]


def require_admin_auth(req: Request) -> str:
    username = current_admin_login(req)
    if not username:
        raise HTTPException(401, "请先使用管理员账号密码登录运营后台。")
    return username


def _valid_identities() -> set[str]:
    orgs = analytics.list_orgs()
    return {
        PROVINCE_SCOPE,
        *COMMISSION_ADMIN_SCOPE_MAP.keys(),
        *{o["std_org_id"] for o in orgs},
        *{o["ygt_id"] for o in orgs},
    }


def _scope_tier_rank(scope: str) -> int:
    if scope == PROVINCE_SCOPE:
        return 4
    meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if meta:
        if meta["tier"] == "city":
            return 3
        if meta["tier"] == "county":
            return 2
    if scope.startswith("YGT_"):
        return 1
    return 0


def _portal_for_scope(scope: str) -> str:
    if is_commission_scope(scope):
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
    # 严格执行行政层级向下包含（省 > 市州 > 区县 > 医共体 > 医院）且目标机构集必须为当前辖区子集
    if _scope_tier_rank(actor) > _scope_tier_rank(target):
        _, actor_orgs = analytics.resolve_scope_orgs(actor)
        _, target_orgs = analytics.resolve_scope_orgs(target)
        actor_ids = {o["std_org_id"] for o in actor_orgs}
        target_ids = {o["std_org_id"] for o in target_orgs}
        if target_ids and target_ids.issubset(actor_ids):
            return target
    raise HTTPException(403, "当前演示身份不能访问该机构。")


def patient_owner(req: Request, response: Response) -> str:
    token = req.cookies.get("dsh_patient_receipt", "")
    if len(token) != 64:
        token = secrets.token_hex(32)
        response.set_cookie("dsh_patient_receipt", token, httponly=True, samesite="strict", path="/api/miniapp")
    return hashlib.sha256(token.encode()).hexdigest()


def peer_service_urls() -> dict[str, str]:
    return {
        "shortage": SHORTAGE_SERVICE_URL,
        "agent": AGENT_SERVICE_URL,
    }


def register_base_routes(
    app: FastAPI,
    *,
    service_mode: Literal["shortage", "agent", "all"],
    service_name: str,
    include_agent_meta: bool,
    office_status_fn: Callable[[], dict[str, Any]] | None = None,
) -> None:
    @app.get("/api/health")
    def health():
        return {"status": "ok", "service": service_name, "service_mode": service_mode}

    @app.get("/api/bootstrap")
    def bootstrap(req: Request, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
        actor = str(actor_ctx["scope"])
        portal = _portal_for_scope(actor)
        orgs = analytics.list_orgs()
        payload: dict[str, Any] = {
            "service_mode": service_mode,
            "peer_urls": peer_service_urls(),
            "current_scope": actor,
            "actor": actor_ctx,
            "province": {"id": PROVINCE_SCOPE, "name": PROVINCE_NAME, "redhead_title": REDHEAD_TITLE},
            "commission_scopes": list(COMMISSION_ADMIN_SCOPES),
            "orgs": orgs,
            "months": MONTHS,
            "default_month": DEFAULT_MONTH,
            "snapshot_date": SNAPSHOT_DATE,
            "privacy_notice": "门急诊处方明细 idCardNo 已执行不可逆脱敏，仅留年龄段与性别用于供需分析",
        }
        if include_agent_meta:
            admin_user = current_admin_login(req)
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
            payload.update(
                {
                    "admin_authenticated": bool(admin_user),
                    "admin_username": admin_user or "",
                    "accounts_preview": accounts,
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
                    "office": office_status_fn() if office_status_fn else {"ready": False},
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
            )
        return payload

    @app.post("/api/session")
    def set_session(body: SessionSelect, response: Response):
        if body.account_id:
            try:
                ctx = ops_service.resolve_actor_context("", body.account_id)
            except PermissionError as exc:
                raise HTTPException(403, str(exc)) from None
            if service_mode == "shortage" and ctx["portal_type"] != "hospital":
                raise HTTPException(403, "缺药登记服务仅支持医院药师身份，卫健委与运营账号请访问数字药政智能体服务。")
            if service_mode == "agent" and ctx["portal_type"] == "hospital":
                raise HTTPException(403, "数字药政智能体服务仅面向卫健委与运营账号，医院端请访问缺药登记服务。")
            ops_service.touch_account_login(ctx["account_id"])
            token = _sign(f"{ctx['scope']}|{ctx['account_id']}")
            response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="strict")
            return {"scope": ctx["scope"], "account_id": ctx["account_id"], "actor": ctx, "ticket": token}

        if not body.scope or body.scope not in _valid_identities():
            raise HTTPException(422, "所选演示身份范围无效。")
        target_portal = _portal_for_scope(body.scope)
        if service_mode == "shortage" and target_portal != "hospital":
            raise HTTPException(403, "缺药登记服务仅支持医疗机构身份，卫健委范围请访问数字药政智能体服务。")
        if service_mode == "agent" and target_portal == "hospital":
            raise HTTPException(403, "数字药政智能体服务仅支持省/市/县卫健委范围，医院端请访问缺药登记服务。")
        ctx = ops_service.resolve_actor_context(body.scope)
        token = _sign(body.scope)
        response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="strict")
        return {"scope": body.scope, "account_id": "", "actor": ctx, "ticket": token}


def mount_spa_frontend(
    app: FastAPI,
    *,
    static_dir: Path,
    entry_html: str,
    routes: tuple[str, ...],
    service_name: str,
    build_hint: str,
) -> None:
    def spa_entry():
        index = static_dir / entry_html
        if index.is_file():
            return FileResponse(index, headers={"Cache-Control": "no-cache"})
        return JSONResponse({"service": service_name, "note": f"前端尚未构建，请运行 {build_hint}"})

    def api_not_found(full_path: str):
        return JSONResponse({"detail": f"当前服务未开放接口：/api/{full_path}"}, status_code=404)

    app.add_api_route(
        "/api/{full_path:path}",
        api_not_found,
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    )

    for path in routes:
        app.add_api_route(path, spa_entry, methods=["GET"])

    if static_dir.is_dir():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="static")
