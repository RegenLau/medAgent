"""全量聚合 FastAPI 入口（向后兼容入口与集成回归测试用；独立部署请使用 backend.shortage_app 与 backend.agent_app）。"""

from __future__ import annotations

from fastapi import FastAPI

from . import office_service, report_service
from .config import STATIC_DIR
from .dsh_agent import friendly_agent_error, run_workbuddy_chat  # noqa: F401
from .routers.agent_routes import agent_router
from .routers.shortage_routes import core_data_router, shortage_router
from .service_common import (
    ACTIVE_CHATS,  # noqa: F401
    COOKIE_NAME,  # noqa: F401
    DEMO_LOCK,  # noqa: F401
    SIGNING_KEY,  # noqa: F401
    build_lifespan,
    install_security_middleware,
    mount_spa_frontend,
    register_base_routes,
)


def create_combined_app() -> FastAPI:
    app = FastAPI(
        title="湖北省药事智能体工作台",
        docs_url=None,
        redoc_url=None,
        lifespan=build_lifespan(
            on_init=lambda: report_service.generate_takeaway_samples(force=False),
            with_worker_pool=True,
        ),
    )
    install_security_middleware(app)
    register_base_routes(
        app,
        service_mode="all",
        service_name="pharmacy-dsh-workbench",
        include_agent_meta=True,
        office_status_fn=office_service.get_office_status,
    )
    app.include_router(core_data_router)
    app.include_router(shortage_router)
    app.include_router(agent_router)
    mount_spa_frontend(
        app,
        static_dir=STATIC_DIR,
        entry_html="index.html",
        routes=("/", "/miniapp", "/hospital", "/commission", "/admin"),
        service_name="pharmacy-dsh-workbench",
        build_hint="npm run build --prefix frontend",
    )
    return app


app = create_combined_app()
