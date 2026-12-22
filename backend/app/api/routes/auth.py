from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
import httpx

from app.core.auth import (
    authenticate_with_identifier,
    get_bearer_token,
    get_current_user,
    get_supabase_service_headers,
    register_user_with_supabase,
    require_role,
    verify_supabase_token,
)
from app.core.config import Settings, get_settings
from app.core.rate_limit import login_rate_limiter
from app.services.prototype_seed import seed_prototype_network_for_user
from app.schemas.auth import (
    USERNAME_PATTERN,
    AuthCapabilitiesResponse,
    AuthStatusResponse,
    AuthenticatedUser,
    LoginRequest,
    LoginResponse,
    ProfileUpdateRequest,
    RegisterRequest,
    RegisterResponse,
    UsernameAvailabilityResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/status", response_model=AuthStatusResponse, summary="Auth Configuration Status")
async def auth_status(settings: Settings = Depends(get_settings)) -> AuthStatusResponse:
    """Report whether Supabase Auth verification is configured on the backend."""
    return AuthStatusResponse(supabase_configured=settings.is_supabase_configured)


@router.get(
    "/capabilities",
    response_model=AuthCapabilitiesResponse,
    summary="Supabase Auth Provider Capabilities",
)
async def auth_capabilities(settings: Settings = Depends(get_settings)) -> AuthCapabilitiesResponse:
    """Inspect live Supabase Auth settings without exposing secrets."""
    if not settings.is_supabase_configured:
        return AuthCapabilitiesResponse(
            message="Supabase is not configured on the backend.",
        )

    base_url = settings.supabase_url.rstrip("/")
    headers = {"apikey": settings.supabase_publishable_key}

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(f"{base_url}/auth/v1/settings", headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Unable to query Supabase Auth settings: {exc}",
        ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Supabase Auth settings returned HTTP {resp.status_code}.",
        )

    data = resp.json()
    external = data.get("external") or {}
    email_enabled = bool(external.get("email", False))
    phone_enabled = bool(external.get("phone", False))
    sms_provider = data.get("sms_provider")

    if settings.is_username_login_configured:
        msg = "Email and Username login are ready. Registration activates accounts immediately without email verification."
    else:
        msg = (
            "Email login is enabled. Add SUPABASE_SECRET_KEY in backend/.env to enable "
            "server-side username-to-email resolution for Username login and instant registration."
        )

    return AuthCapabilitiesResponse(
        email_enabled=email_enabled,
        phone_enabled=phone_enabled,
        email_autoconfirm=bool(data.get("mailer_autoconfirm", False)),
        phone_autoconfirm=bool(data.get("phone_autoconfirm", False)),
        username_login_configured=settings.is_username_login_configured,
        sms_provider=str(sms_provider) if sms_provider else None,
        message=msg,
    )


@router.get("/username-availability", response_model=UsernameAvailabilityResponse, summary="Check Username Availability")
async def check_username_availability(
    request: Request,
    username: str = Query(..., min_length=1, max_length=64),
    settings: Settings = Depends(get_settings),
) -> UsernameAvailabilityResponse:
    """Validate username format and check case-insensitive uniqueness without leaking private user data."""
    client_host = request.client.host if request.client else "unknown"
    login_rate_limiter.check(f"uname:{client_host}")

    normalized = username.strip().lower()
    if not USERNAME_PATTERN.match(normalized):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Username must be 3–30 characters (lowercase letters, numbers, underscores) and start with a letter or number.",
        )

    if not settings.is_username_login_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Username availability lookup requires Supabase secret key configuration.",
        )

    base_url = settings.supabase_url.rstrip("/")
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(
                f"{base_url}/rest/v1/profiles",
                params={"username": f"eq.{normalized}", "select": "id", "limit": "1"},
                headers=get_supabase_service_headers(settings),
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to check username availability: {exc}",
            ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to verify username availability right now.",
        )

    rows = resp.json()
    available = not (isinstance(rows, list) and len(rows) > 0)
    return UsernameAvailabilityResponse(username=normalized, available=available)


@router.post("/register", response_model=RegisterResponse, summary="Validated Client or Freelancer Registration")
async def register_account(
    payload: RegisterRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> RegisterResponse:
    """Enforce mandatory unique lowercase username validation and register via Supabase Auth."""
    client_host = request.client.host if request.client else "unknown"
    login_rate_limiter.check(f"register:{client_host}")
    result = await register_user_with_supabase(payload, settings)
    if result.id and settings.enable_demo_auto_seed:
        await seed_prototype_network_for_user(
            user_id=result.id,
            role=result.role,
            settings=settings,
        )
    return result


@router.post("/login", response_model=LoginResponse, summary="Rate-Limited Username or Email Login")
async def login_with_username_or_email(
    payload: LoginRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> LoginResponse:
    """Authenticate using either username+password or email+password via Supabase Auth."""
    client_host = request.client.host if request.client else "unknown"
    rate_key = f"{client_host}:{payload.identifier.strip().lower()}"
    login_rate_limiter.check(rate_key)
    return await authenticate_with_identifier(payload.identifier, payload.password, settings)


@router.get("/me", response_model=AuthenticatedUser, summary="Verify Current Authenticated User")
async def get_authenticated_user(
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedUser:
    """Return the verified user identity derived solely from the Bearer token."""
    return current_user


@router.get("/client-only", response_model=AuthenticatedUser, summary="Client Role Verification")
async def verify_client_access(
    current_user: AuthenticatedUser = Depends(require_role("client")),
) -> AuthenticatedUser:
    """Protected endpoint accessible only to verified Client accounts."""
    return current_user


@router.get("/freelancer-only", response_model=AuthenticatedUser, summary="Freelancer Role Verification")
async def verify_freelancer_access(
    current_user: AuthenticatedUser = Depends(require_role("freelancer")),
) -> AuthenticatedUser:
    """Protected endpoint accessible only to verified Freelancer accounts."""
    return current_user


@router.patch("/profile", response_model=AuthenticatedUser, summary="Update Own Profile (RLS-Scoped)")
async def update_own_profile(
    payload: ProfileUpdateRequest,
    current_user: AuthenticatedUser = Depends(get_current_user),
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """Update allowed profile fields in Supabase using the caller's own Bearer token."""
    update_fields = payload.model_dump(exclude_none=True)
    if not update_fields:
        return current_user

    base_url = settings.supabase_url.rstrip("/")
    headers = {
        "Authorization": f"Bearer {token}",
        "apikey": settings.supabase_publishable_key,
        "Prefer": "return=representation",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.patch(
                f"{base_url}/rest/v1/profiles",
                params={"id": f"eq.{current_user.id}"},
                json=update_fields,
                headers=headers,
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to update profile in Supabase: {exc}",
            ) from exc

    if resp.status_code in (401, 403):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to update this profile.",
        )
    if resp.status_code not in (200, 204):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Profile update failed (HTTP {resp.status_code}).",
        )

    return await verify_supabase_token(token, settings)
