from collections.abc import Callable
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import httpx

from app.core.config import Settings, get_settings
from app.schemas.auth import AuthenticatedUser, LoginResponse, RegisterRequest, RegisterResponse

bearer_scheme = HTTPBearer(auto_error=False)


def get_supabase_service_headers(settings: Settings) -> dict[str, str]:
    """Build headers supporting both modern sb_secret_ keys and legacy service_role JWTs."""
    secret = settings.effective_secret_key
    headers = {"apikey": secret}
    if not secret.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {secret}"
    return headers


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def compute_profile_completion(
    *,
    full_name: str | None,
    username: str | None,
    email_verified: bool,
    mobile_number: str | None,
    bio: str,
    role: str | None,
    primary_skill: str | None,
    email: str | None = None,
) -> int:
    """Compute profile completion percentage strictly from verified profile fields."""
    checks = [
        bool(full_name and len(full_name.strip()) >= 2),
        bool(username and username.strip()),
        bool(email_verified or (email and email.strip())),
        bool(mobile_number and mobile_number.strip()),
        bool(bio and bio.strip()),
    ]
    if role == "freelancer":
        checks.append(bool(primary_skill and primary_skill.strip()))

    completed = sum(1 for passed in checks if passed)
    return round((completed / len(checks)) * 100)


async def verify_supabase_token(
    token: str,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> AuthenticatedUser:
    """Verify a Supabase Auth JWT via /auth/v1/user and load the user's RLS-scoped profile."""
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase authentication is not configured on the backend.",
        )

    base_url = settings.supabase_url.rstrip("/")
    headers = {
        "Authorization": f"Bearer {token}",
        "apikey": settings.supabase_publishable_key,
    }

    async def _perform_verification(client: httpx.AsyncClient) -> AuthenticatedUser:
        try:
            auth_resp = await client.get(f"{base_url}/auth/v1/user", headers=headers)
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to contact Supabase Auth service: {exc}",
            ) from exc

        if auth_resp.status_code in (401, 403):
            raise _unauthorized("Invalid or expired Supabase access token.")
        if auth_resp.status_code != 200:
            raise _unauthorized("Could not validate authentication credentials.")

        user_data: dict[str, Any] = auth_resp.json()
        user_id = str(user_data.get("id") or "")
        email = str(user_data.get("email") or "")
        if not user_id:
            raise _unauthorized("Authenticated token did not return a valid user identity.")

        user_meta = user_data.get("user_metadata") or {}
        raw_role = user_meta.get("role")
        role = raw_role if raw_role in ("client", "freelancer") else None
        username: str | None = user_meta.get("username")
        full_name = user_meta.get("full_name")
        mobile_number = user_data.get("phone") or user_meta.get("mobile_number")
        primary_skill = user_meta.get("primary_skill")
        avatar_url = user_meta.get("avatar_url")
        bio = ""
        location = ""
        skills: list[str] = []
        email_verified = bool(user_data.get("email_confirmed_at"))
        phone_verified = bool(user_data.get("phone_confirmed_at"))

        # Authoritatively read profile using caller's Bearer token (RLS enforced)
        try:
            profile_resp = await client.get(
                f"{base_url}/rest/v1/profiles",
                params={
                    "id": f"eq.{user_id}",
                    "select": "username,full_name,email,mobile_number,role,primary_skill,email_verified,phone_verified,avatar_url,bio,location,skills,profile_completion",
                },
                headers=headers,
            )
            if profile_resp.status_code == 200:
                rows = profile_resp.json()
                if isinstance(rows, list) and rows:
                    row = rows[0]
                    username = row.get("username") or username
                    full_name = row.get("full_name") or full_name
                    email = row.get("email") or email
                    mobile_number = row.get("mobile_number") or mobile_number
                    db_role = row.get("role")
                    if db_role in ("client", "freelancer"):
                        role = db_role
                    primary_skill = row.get("primary_skill") or primary_skill
                    avatar_url = row.get("avatar_url") or avatar_url
                    bio = row.get("bio") or ""
                    location = row.get("location") or ""
                    if isinstance(row.get("skills"), list):
                        skills = [str(s) for s in row["skills"]]
                    if "email_verified" in row:
                        email_verified = bool(row["email_verified"]) or email_verified
                    if "phone_verified" in row:
                        phone_verified = bool(row["phone_verified"]) or phone_verified
        except httpx.HTTPError:
            pass

        completion = compute_profile_completion(
            full_name=full_name,
            username=username,
            email_verified=email_verified,
            mobile_number=mobile_number,
            bio=bio,
            role=role,
            primary_skill=primary_skill,
            email=email,
        )

        return AuthenticatedUser(
            id=user_id,
            username=username,
            email=email,
            mobile_number=mobile_number,
            role=role,
            primary_skill=primary_skill,
            full_name=full_name,
            avatar_url=avatar_url,
            bio=bio,
            location=location,
            skills=skills,
            email_verified=email_verified,
            phone_verified=phone_verified,
            profile_completion=completion,
        )

    if http_client is not None:
        return await _perform_verification(http_client)

    async with httpx.AsyncClient(timeout=10.0) as client:
        return await _perform_verification(client)


async def authenticate_with_identifier(
    identifier: str,
    password: str,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> LoginResponse:
    """Resolve username->email server-side when needed, then authenticate via Supabase Auth."""
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase authentication is not configured on the backend.",
        )

    base_url = settings.supabase_url.rstrip("/")
    normalized = identifier.strip().lower()

    async def _perform_login(client: httpx.AsyncClient) -> LoginResponse:
        if "@" in normalized:
            resolved_email = normalized
        else:
            if not settings.is_username_login_configured:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Username login requires SUPABASE_SECRET_KEY in backend configuration.",
                )

            service_headers = get_supabase_service_headers(settings)
            try:
                lookup_resp = await client.get(
                    f"{base_url}/rest/v1/profiles",
                    params={"username": f"eq.{normalized}", "select": "email", "limit": "1"},
                    headers=service_headers,
                )
            except httpx.HTTPError as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Failed to contact Supabase profile lookup: {exc}",
                ) from exc

            if lookup_resp.status_code != 200:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="Unable to verify credentials at this time.",
                )

            rows = lookup_resp.json()
            if not isinstance(rows, list) or not rows or not rows[0].get("email"):
                # Generic error prevents revealing whether the username exists
                raise _unauthorized("Invalid username/email or password.")
            resolved_email = str(rows[0]["email"]).strip().lower()

        try:
            token_resp = await client.post(
                f"{base_url}/auth/v1/token",
                params={"grant_type": "password"},
                headers={
                    "apikey": settings.supabase_publishable_key,
                    "Content-Type": "application/json",
                },
                json={"email": resolved_email, "password": password},
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to contact Supabase Auth service: {exc}",
            ) from exc

        if token_resp.status_code != 200:
            err_body = {}
            try:
                err_body = token_resp.json()
            except ValueError:
                pass
            err_desc = str(err_body.get("error_description") or err_body.get("msg") or "")
            if "email not confirmed" in err_desc.lower():
                raise _unauthorized(
                    "This legacy account is awaiting activation in Supabase Auth. Please contact support."
                )
            raise _unauthorized("Invalid username/email or password.")

        token_data = token_resp.json()
        access_token = str(token_data.get("access_token") or "")
        refresh_token = str(token_data.get("refresh_token") or "")
        expires_in = int(token_data.get("expires_in") or 3600)
        if not access_token or not refresh_token:
            raise _unauthorized("Authentication did not return a valid session.")

        verified_user = await verify_supabase_token(access_token, settings, http_client=client)
        return LoginResponse(
            access_token=access_token,
            refresh_token=refresh_token,
            token_type=str(token_data.get("token_type") or "bearer"),
            expires_in=expires_in,
            user=verified_user,
        )

    if http_client is not None:
        return await _perform_login(http_client)

    async with httpx.AsyncClient(timeout=10.0) as client:
        return await _perform_login(client)


async def register_user_with_supabase(
    payload: RegisterRequest,
    settings: Settings,
    redirect_to: str | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> RegisterResponse:
    """Validate unique lowercase username and register a pre-confirmed user through Supabase Auth."""
    if not settings.is_supabase_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase authentication is not configured on the backend.",
        )

    if not settings.is_username_login_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Registration without email verification requires SUPABASE_SECRET_KEY in backend configuration.",
        )

    base_url = settings.supabase_url.rstrip("/")
    service_headers = get_supabase_service_headers(settings)
    _ = redirect_to

    async def _perform_signup(client: httpx.AsyncClient) -> RegisterResponse:
        # Check duplicate username, email, or mobile_number cleanly before calling Supabase Auth Admin
        try:
            existing_resp = await client.get(
                f"{base_url}/rest/v1/profiles",
                params={
                    "or": f"(username.eq.{payload.username},email.eq.{payload.email},mobile_number.eq.{payload.mobile_number})",
                    "select": "id,username,email,mobile_number",
                    "limit": "5",
                },
                headers=service_headers,
            )
            if existing_resp.status_code == 200:
                rows = existing_resp.json()
                if isinstance(rows, list) and rows:
                    for row in rows:
                        if str(row.get("username") or "").strip().lower() == payload.username:
                            raise HTTPException(
                                status_code=status.HTTP_409_CONFLICT,
                                detail="Username already exists. Please choose another username.",
                            )
                        if str(row.get("email") or "").strip().lower() == payload.email:
                            raise HTTPException(
                                status_code=status.HTTP_409_CONFLICT,
                                detail="An account with this email already exists.",
                            )
                        if str(row.get("mobile_number") or "").strip() == payload.mobile_number:
                            raise HTTPException(
                                status_code=status.HTTP_409_CONFLICT,
                                detail="An account with this mobile number already exists.",
                            )
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Username already exists. Please choose another username.",
                    )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Unable to verify username uniqueness: {exc}",
            ) from exc

        admin_user_body: dict[str, Any] = {
            "email": payload.email,
            "password": payload.password,
            "email_confirm": True,
            "user_metadata": {
                "full_name": payload.full_name,
                "username": payload.username,
                "role": payload.role,
                "mobile_number": payload.mobile_number,
                "primary_skill": payload.primary_skill,
            },
        }

        try:
            signup_resp = await client.post(
                f"{base_url}/auth/v1/admin/users",
                headers={
                    **service_headers,
                    "Content-Type": "application/json",
                },
                json=admin_user_body,
            )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to contact Supabase Auth service: {exc}",
            ) from exc

        if signup_resp.status_code not in (200, 201):
            err_msg = ""
            err_code = ""
            try:
                err_data = signup_resp.json()
                err_msg = str(
                    err_data.get("msg")
                    or err_data.get("error_description")
                    or err_data.get("message")
                    or ""
                )
                err_code = str(err_data.get("error_code") or err_data.get("code") or "").lower()
            except ValueError:
                pass
            lowered = err_msg.lower()
            if "username" in lowered and ("exists" in lowered or "taken" in lowered or "unique" in lowered):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Username already exists. Please choose another username.",
                )
            if err_code == "email_exists" or (
                "email" in lowered and ("already" in lowered or "exists" in lowered or "registered" in lowered)
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists.",
                )
            if "mobile" in lowered and ("already" in lowered or "exists" in lowered):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this mobile number already exists.",
                )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=err_msg or "Unable to complete registration.",
            )

        data = signup_resp.json()
        user_obj = data.get("user") or data
        identities = user_obj.get("identities") if isinstance(user_obj, dict) else None
        if isinstance(identities, list) and len(identities) == 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists.",
            )

        return RegisterResponse(
            id=user_obj.get("id") if isinstance(user_obj, dict) else None,
            username=payload.username,
            email=payload.email,
            role=payload.role,
            needs_email_verification=False,
            message="Registration successful. You can log in immediately with your username or email and password.",
        )

    if http_client is not None:
        return await _perform_signup(http_client)

    async with httpx.AsyncClient(timeout=10.0) as client:
        return await _perform_signup(client)


async def get_bearer_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str:
    """Extract and validate presence of an Authorization Bearer token."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials.strip():
        raise _unauthorized("Missing or malformed Authorization Bearer token.")
    token = credentials.credentials.strip()
    if token.lower() in {"undefined", "null"}:
        raise _unauthorized("Invalid or expired Supabase access token.")
    return token


async def get_current_user(
    token: str = Depends(get_bearer_token),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """FastAPI dependency that validates the Authorization Bearer token via Supabase Auth."""
    return await verify_supabase_token(token, settings)


def require_role(*allowed_roles: str) -> Callable[[AuthenticatedUser], AuthenticatedUser]:
    """Enforce verified role authorization on protected FastAPI routes."""

    def _role_checker(current_user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if not current_user.role or current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access restricted to {', '.join(allowed_roles)} accounts.",
            )
        return current_user

    return _role_checker
