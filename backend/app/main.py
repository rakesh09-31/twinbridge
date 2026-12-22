from contextlib import asynccontextmanager
import logging
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.ai_twin import router as ai_twin_router
from app.api.routes.auth import router as auth_router
from app.api.routes.chat import router as chat_router
from app.api.routes.direct_chat import router as direct_chat_router
from app.api.routes.client_workspace import router as client_workspace_router
from app.api.routes.communications import router as communications_router
from app.api.routes.domain import router as domain_router
from app.api.routes.dual_agent import router as dual_agent_router
from app.api.routes.freelancer_ai import router as freelancer_ai_router
from app.api.routes.health import router as health_router
from app.api.routes.dev_demo import router as dev_demo_router
from app.api.routes.phase11_notifications import router as phase11_notifications_router
from app.api.routes.phase11_reports import router as phase11_reports_router
from app.api.routes.phase9 import router as phase9_router
from app.api.routes.personal_clone import router as personal_clone_router
from app.api.routes.solution_discovery import router as solution_discovery_router
from app.api.routes.social import router as social_router
from app.api.routes.stories import router as stories_router
from app.core.config import get_settings, validate_runtime_settings
from app.services.ai_service import ClientAiTwinService

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Validate configuration and check active AI provider availability when not in serverless cold start."""
    settings = get_settings()
    is_serverless = bool(os.getenv("VERCEL") or os.getenv("VERCEL_ENV"))
    config_errors = validate_runtime_settings(settings)
    if config_errors:
        fatal_errors = [
            err for err in config_errors if "OLLAMA_BASE_URL" not in err and (not is_serverless or "CORS_ORIGINS" not in err)
        ]
        for err in config_errors:
            logger.warning("Configuration warning: %s", err)
        if fatal_errors and settings.environment.strip().lower() == "production":
            raise RuntimeError("Invalid production configuration: " + "; ".join(fatal_errors))

    if is_serverless:
        application.state.ai_health = None
    else:
        ai_health, _models = await ClientAiTwinService(settings).check_model_health()
        application.state.ai_health = ai_health
        if ai_health.model_available:
            logger.info(
                "Client AI Twin model '%s' is ready via %s.",
                ai_health.configured_model,
                ai_health.provider,
            )
        else:
            logger.warning("Client AI Twin model unavailable at startup: %s", ai_health.error_message)
    yield


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    settings = get_settings()
    is_prod = settings.environment.strip().lower() == "production"

    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="TwinBridge AI — An Autonomous Dual-Agent Platform for Intelligent Client–Freelancer Collaboration",
        lifespan=lifespan,
        docs_url=None if is_prod else "/api/docs",
        redoc_url=None if is_prod else "/api/redoc",
        openapi_url=None if is_prod else "/api/openapi.json",
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_origin_regex=settings.effective_cors_origin_regex or None,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
    )

    application.include_router(health_router, prefix="/api")
    application.include_router(auth_router, prefix="/api")
    application.include_router(phase11_notifications_router, prefix="/api")
    application.include_router(phase11_reports_router, prefix="/api")
    application.include_router(domain_router, prefix="/api")
    application.include_router(chat_router, prefix="/api")
    application.include_router(direct_chat_router, prefix="/api")
    application.include_router(communications_router, prefix="/api")
    application.include_router(ai_twin_router, prefix="/api")
    application.include_router(personal_clone_router, prefix="/api")
    application.include_router(client_workspace_router, prefix="/api")
    application.include_router(freelancer_ai_router, prefix="/api")
    application.include_router(dual_agent_router, prefix="/api")
    application.include_router(phase9_router, prefix="/api")
    application.include_router(solution_discovery_router, prefix="/api")
    application.include_router(social_router, prefix="/api")
    application.include_router(stories_router, prefix="/api")
    if settings.environment.strip().lower() in {"development", "dev", "local"}:
        application.include_router(dev_demo_router, prefix="/api")

    @application.get("/", tags=["root"])
    async def root() -> dict[str, str]:
        """Root metadata endpoint."""
        return {
            "name": "TwinBridge AI",
            "service": settings.app_name,
            "version": settings.app_version,
            "health_endpoint": "/api/health",
        }

    return application


app = create_app()
