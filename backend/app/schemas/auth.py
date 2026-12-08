import re
from typing import List, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

USERNAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_]{2,29}$")
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
E164_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")


class AuthenticatedUser(BaseModel):
    """Verified user identity derived from Supabase Auth and RLS-scoped public.profiles."""

    id: str
    username: str | None = None
    email: str
    mobile_number: str | None = None
    role: Literal["client", "freelancer"] | None = None
    primary_skill: str | None = None
    full_name: str | None = None
    avatar_url: str | None = None
    bio: str = ""
    location: str = ""
    skills: List[str] = Field(default_factory=list)
    email_verified: bool = False
    phone_verified: bool = False
    profile_completion: int = 0


class RegisterRequest(BaseModel):
    """Validated registration payload enforcing mandatory unique lowercase username."""

    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=120)
    username: str
    email: str
    password: str = Field(min_length=8, max_length=256)
    mobile_number: str
    role: Literal["client", "freelancer"]
    primary_skill: str | None = Field(default=None, max_length=100)

    @field_validator("full_name", mode="before")
    @classmethod
    def clean_full_name(cls, value: str) -> str:
        if not isinstance(value, str) or len(value.strip()) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return value.strip()

    @field_validator("username", mode="before")
    @classmethod
    def normalize_and_validate_username(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Username is required.")
        normalized = value.strip().lower()
        if not normalized:
            raise ValueError("Username is required.")
        if not USERNAME_PATTERN.match(normalized):
            raise ValueError(
                "Username must be 3–30 characters (lowercase letters, numbers, underscores) and start with a letter or number."
            )
        return normalized

    @field_validator("email", mode="before")
    @classmethod
    def normalize_and_validate_email(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Valid email address is required.")
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.match(normalized):
            raise ValueError("Please enter a valid email address.")
        return normalized

    @field_validator("mobile_number", mode="before")
    @classmethod
    def validate_mobile(cls, value: str) -> str:
        if not isinstance(value, str):
            raise ValueError("Mobile number is required.")
        cleaned = value.strip()
        if not E164_PATTERN.match(cleaned):
            raise ValueError("Mobile number must be in valid E.164 format with country code.")
        return cleaned

    @field_validator("password")
    @classmethod
    def validate_password_complexity(cls, value: str) -> str:
        if not any(c.isalpha() for c in value) or not any(c.isdigit() for c in value):
            raise ValueError("Password must include at least one letter and one number.")
        return value

    @model_validator(mode="after")
    def validate_freelancer_skill(self) -> "RegisterRequest":
        if self.role == "freelancer":
            if not self.primary_skill or len(self.primary_skill.strip()) < 2:
                raise ValueError("Primary skill is required for freelancer registration.")
            self.primary_skill = self.primary_skill.strip()
        else:
            self.primary_skill = None
        return self


class RegisterResponse(BaseModel):
    """Result of Supabase user registration."""

    id: str | None = None
    username: str
    email: str
    role: Literal["client", "freelancer"]
    needs_email_verification: bool
    message: str


class ProfileUpdateRequest(BaseModel):
    """Strictly editable profile fields (username, role, and verification flags are forbidden)."""

    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    bio: str | None = Field(default=None, max_length=1000)
    location: str | None = Field(default=None, max_length=160)
    primary_skill: str | None = Field(default=None, max_length=100)
    skills: List[str] | None = None
    avatar_url: str | None = None


class UsernameAvailabilityResponse(BaseModel):
    """Availability status for a requested username (exposes no private profile fields)."""

    username: str
    available: bool


class LoginRequest(BaseModel):
    """Credentials payload supporting either username or email + password."""

    identifier: str = Field(min_length=2, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class LoginResponse(BaseModel):
    """Supabase Auth session tokens paired with the verified user profile."""

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int = 3600
    user: AuthenticatedUser


class AuthStatusResponse(BaseModel):
    """Public auth configuration status without exposing credentials."""

    supabase_configured: bool
    auth_provider: str = "supabase"


class AuthCapabilitiesResponse(BaseModel):
    """Live Supabase Auth provider capabilities (never exposes secrets)."""

    email_enabled: bool = False
    phone_enabled: bool = False
    email_autoconfirm: bool = False
    phone_autoconfirm: bool = False
    username_login_configured: bool = False
    sms_provider: str | None = None
    message: str
