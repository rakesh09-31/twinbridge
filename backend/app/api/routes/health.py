from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.config import Settings, get_settings
from app.core.supabase import check_supabase_connection
from app.schemas.ai_twin import AiHealthResponse
from app.schemas.health import HealthResponse, SupabaseHealthResponse
from app.services.ai_service import ClientAiTwinService

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse, summary="Backend Health Check")
async def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return service health metadata for frontend connectivity checks."""
    return HealthResponse(
        status="healthy",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=datetime.now(timezone.utc).isoformat(),
        phase="Phase 2 - Supabase Connection",
    )


@router.get(
    "/health/supabase",
    response_model=SupabaseHealthResponse,
    summary="Supabase Connection Health Check",
)
async def supabase_health_check(
    settings: Settings = Depends(get_settings),
) -> SupabaseHealthResponse:
    """Verify Supabase connectivity and publishable key validity without exposing credentials."""
    return await check_supabase_connection(settings)


@router.get(
    "/ai/health",
    response_model=AiHealthResponse,
    summary="AI Model Health Check",
)
async def ai_health_check(
    settings: Settings = Depends(get_settings),
) -> AiHealthResponse:
    """Check active AI provider reachability and configured model availability without exposing secrets."""
    health, _models = await ClientAiTwinService(settings).check_model_health()
    return health


@router.get(
    "/health/diagnostics",
    summary="Authenticated Safe Runtime Diagnostics",
)
async def runtime_diagnostics(
    current_user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    """Return non-secret deployment diagnostics (CORS allowlist & provider flags) for signed-in users."""
    _ = current_user
    return {
        "environment": settings.environment,
        "ai_provider": settings.effective_ai_provider,
        "supabase_configured": settings.is_supabase_configured,
        "gemini_configured": settings.is_gemini_configured,
        "cors_origins": settings.cors_origins_list,
        "cors_origin_regex_configured": bool(settings.effective_cors_origin_regex),
    }
