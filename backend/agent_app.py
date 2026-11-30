"""独立服务 2：卫健委数字药政智能体与治理服务（默认端口 8917）。

仅承载：
- 省/市/县三级卫健委数字药政智能体（/commission）
- 技能、模型与治理后台（/admin）
- 只读供需/库存分析数据接口（不暴露患者提交接口与回电手机号）

可独立部署在卫生专网与高算力节点。
"""

from __future__ import annotations

from fastapi import FastAPI

from . import office_service, report_service
from .config import AGENT_STATIC_DIR
from .routers.agent_routes import agent_router
from .routers.shortage_routes import core_data_router
from .service_common import (
    build_lifespan,
    install_security_middleware,
    mount_spa_frontend,
    register_base_routes,
)


def create_agent_app() -> FastAPI:
    app = FastAPI(
        title="湖北省卫健委 · 数字药政智能体服务",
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
        service_mode="agent",
        service_name="pharmacy-agent-service",
        include_agent_meta=True,
        office_status_fn=office_service.get_office_status,
    )
    app.include_router(core_data_router)
    app.include_router(agent_router)
    mount_spa_frontend(
        app,
        static_dir=AGENT_STATIC_DIR,
        entry_html="agent.html",
        routes=("/", "/commission", "/admin"),
        service_name="pharmacy-agent-service",
        build_hint="npm run build:agent --prefix frontend",
    )
    return app


app = create_agent_app()
