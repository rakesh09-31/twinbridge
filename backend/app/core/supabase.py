from time import perf_counter
from typing import Any
from urllib.parse import urlparse

import httpx

from app.core.config import Settings
from app.schemas.health import SupabaseHealthResponse


def validate_supabase_settings(settings: Settings) -> tuple[bool, str | None, str | None]:
    """Validate Supabase URL and publishable key without leaking credentials."""
    url = settings.supabase_url.strip()
    key = settings.supabase_publishable_key.strip()

    if not url or not key:
        return False, "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not configured.", None

    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return False, "SUPABASE_URL must be a valid http(s) URL.", None

    if key.startswith("sb_secret_"):
        return False, "SUPABASE_PUBLISHABLE_KEY must not contain a Supabase secret key.", parsed.netloc

    return True, None, parsed.netloc


async def check_supabase_connection(
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> SupabaseHealthResponse:
    """Safely verify Supabase project reachability and publishable key validity."""
    is_valid, validation_error, project_host = validate_supabase_settings(settings)
    if not is_valid:
        return SupabaseHealthResponse(
            status="unconfigured" if not settings.supabase_url.strip() or not settings.supabase_publishable_key.strip() else "invalid_config",
            connected=False,
            configured=False,
            project_host=project_host,
            message=validation_error or "Invalid Supabase configuration.",
        )

    base_url = settings.supabase_url.strip().rstrip("/")
    headers = {"apikey": settings.supabase_publishable_key.strip()}
    started = perf_counter()

    async def _probe(client: httpx.AsyncClient) -> SupabaseHealthResponse:
        try:
            health_resp = await client.get(f"{base_url}/auth/v1/health", headers=headers)
        except httpx.HTTPError as exc:
            return SupabaseHealthResponse(
                status="unreachable",
                connected=False,
                configured=True,
                project_host=project_host,
                message=f"Failed to reach Supabase project: {exc.__class__.__name__}",
            )

        if health_resp.status_code != 200:
            return SupabaseHealthResponse(
                status="error",
                connected=False,
                configured=True,
                project_host=project_host,
                message=f"Supabase auth health endpoint returned HTTP {health_resp.status_code}.",
            )

        health_data: dict[str, Any] = {}
        try:
            health_data = health_resp.json()
        except ValueError:
            pass

        try:
            settings_resp = await client.get(f"{base_url}/auth/v1/settings", headers=headers)
        except httpx.HTTPError as exc:
            return SupabaseHealthResponse(
                status="unreachable",
                connected=False,
                configured=True,
                project_host=project_host,
                message=f"Failed to validate Supabase publishable key: {exc.__class__.__name__}",
            )

        latency_ms = round((perf_counter() - started) * 1000)

        if settings_resp.status_code != 200:
            return SupabaseHealthResponse(
                status="auth_error",
                connected=False,
                configured=True,
                project_host=project_host,
                auth_service=health_data.get("name"),
                auth_version=health_data.get("version"),
                latency_ms=latency_ms,
                message=f"Supabase publishable key validation failed (HTTP {settings_resp.status_code}).",
            )

        return SupabaseHealthResponse(
            status="connected",
            connected=True,
            configured=True,
            project_host=project_host,
            auth_service=health_data.get("name", "GoTrue"),
            auth_version=health_data.get("version"),
            latency_ms=latency_ms,
            message="Supabase project is reachable and publishable key is valid.",
        )

    if http_client is not None:
        return await _probe(http_client)

    async with httpx.AsyncClient(timeout=10.0) as client:
        return await _probe(client)
