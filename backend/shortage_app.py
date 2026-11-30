"""独立服务 1：缺药登记与医院药学服务（默认端口 8916）。

仅承载：
- 患者小程序端（/miniapp：一码管医疗、缺药登记、全屏 AI 拍照识药、AI 数智人药师、办理进度）
- 医院端缺药后台（/hospital：缺药待办审批、院内余缺登记、智能库管）

不导入大模型 SDK、Word/PDF 报告引擎或运营后台，可独立部署在外网/前置机服务器。
"""

from __future__ import annotations

from fastapi import FastAPI

from .config import SHORTAGE_STATIC_DIR
from .routers.shortage_routes import core_data_router, shortage_router
from .service_common import (
    build_lifespan,
    install_security_middleware,
    mount_spa_frontend,
    register_base_routes,
)


def create_shortage_app() -> FastAPI:
    app = FastAPI(
        title="湖北省缺药登记与医院药学服务",
        docs_url=None,
        redoc_url=None,
        lifespan=build_lifespan(on_init=None, with_worker_pool=False),
    )
    install_security_middleware(app)
    register_base_routes(
        app,
        service_mode="shortage",
        service_name="pharmacy-shortage-service",
        include_agent_meta=False,
    )
    app.include_router(core_data_router)
    app.include_router(shortage_router)
    mount_spa_frontend(
        app,
        static_dir=SHORTAGE_STATIC_DIR,
        entry_html="shortage.html",
        routes=("/", "/miniapp", "/hospital"),
        service_name="pharmacy-shortage-service",
        build_hint="npm run build:shortage --prefix frontend",
    )
    return app


app = create_shortage_app()
