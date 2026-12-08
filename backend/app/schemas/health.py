from pydantic import BaseModel


class HealthResponse(BaseModel):
    """Response schema for the backend health-check endpoint."""

    status: str
    service: str
    version: str
    environment: str
    timestamp: str
    phase: str


class SupabaseHealthResponse(BaseModel):
    """Safe Supabase connection health response without exposing credentials."""

    status: str
    connected: bool
    configured: bool
    project_host: str | None = None
    auth_service: str | None = None
    auth_version: str | None = None
    latency_ms: int | None = None
    message: str
