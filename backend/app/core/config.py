from functools import lru_cache
import json
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    app_name: str = "TwinBridge AI Backend"
    app_version: str = "0.1.0"
    environment: str = "development"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    cors_origin_regex: str = ""
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_secret_key: str = ""
    supabase_service_role_key: str = ""

    # Phase 5: WhatsApp Business Cloud API (Meta)
    whatsapp_access_token: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_business_account_id: str = ""
    whatsapp_webhook_verify_token: str = ""
    whatsapp_app_secret: str = ""

    # Phase 5: Email (Resend)
    resend_api_key: str = ""
    email_from_address: str = ""
    resend_webhook_secret: str = ""

    # Hybrid AI Provider Configuration (Gemini default when GEMINI_API_KEY is configured; Ollama for local-only dev)
    ai_provider: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = ""
    gemini_timeout: float = 90.0

    # Phase 5 & 6: Ollama & Optional Audio Transcription
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:4b"
    ollama_timeout: float = 90.0
    ai_temperature: float = 0.4
    allow_localhost_ollama: bool = False
    transcription_api_url: str = ""
    transcription_api_key: str = ""

    # Phase 10: Intelligent Solution Discovery Engine (Web Search Adapter)
    search_provider: str = ""
    tavily_api_key: str = ""
    brave_search_api_key: str = ""
    search_timeout: float = 15.0
    search_max_results: int = 8

    # Phase 11: Reports & Notification Engine
    report_storage_bucket: str = "project-reports"
    notification_max_retries: int = 2

    # Prototype/Development Demo Auto-Seeding (strictly disabled in production)
    enable_demo_auto_seed: bool = False

    model_config = SettingsConfigDict(
        env_file=(str(_BACKEND_ENV_FILE), ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def effective_secret_key(self) -> str:
        """Return whichever server-side Supabase secret/service_role key is configured."""
        return self.supabase_secret_key.strip() or self.supabase_service_role_key.strip()

    @property
    def cors_origins_list(self) -> List[str]:
        """Return normalized, deduplicated CORS origins from JSON list or delimited string."""
        raw = self.cors_origins.strip().strip('"').strip("'").strip()
        if not raw:
            return []
        candidates: list[str]
        if raw.startswith("["):
            parsed = json.loads(raw)
            candidates = [str(origin) for origin in parsed] if isinstance(parsed, list) else [raw]
        else:
            normalized_raw = raw.replace("\r\n", ",").replace("\n", ",").replace(";", ",")
            candidates = normalized_raw.split(",")

        seen: set[str] = set()
        result: list[str] = []
        for item in candidates:
            cleaned = item.strip().strip('"').strip("'").strip().rstrip("/")
            if not cleaned:
                continue
            key = cleaned.lower()
            if key not in seen:
                seen.add(key)
                result.append(cleaned)
        return result

    @property
    def effective_cors_origin_regex(self) -> str:
        """Return normalized CORS origin regex stripped of accidental surrounding quotes."""
        return self.cors_origin_regex.strip().strip('"').strip("'").strip()

    @property
    def is_supabase_configured(self) -> bool:
        """Return True when Supabase URL and publishable key are configured."""
        return bool(self.supabase_url.strip() and self.supabase_publishable_key.strip())

    @property
    def is_username_login_configured(self) -> bool:
        """Return True when server-side secret key is configured for username resolution."""
        return bool(self.is_supabase_configured and self.effective_secret_key)

    @property
    def is_whatsapp_configured(self) -> bool:
        """Return True when Meta WhatsApp Business Cloud API credentials are configured."""
        return bool(self.whatsapp_access_token.strip() and self.whatsapp_phone_number_id.strip())

    @property
    def is_email_configured(self) -> bool:
        """Return True when Resend API key and verified sender address are configured."""
        return bool(self.resend_api_key.strip() and self.email_from_address.strip())

    @property
    def is_transcription_configured(self) -> bool:
        """Return True when an external audio transcription endpoint is configured."""
        return bool(self.transcription_api_url.strip())

    @property
    def effective_ai_provider(self) -> str:
        """Return the normalized active AI provider name ('gemini' or 'ollama')."""
        explicit = self.ai_provider.strip().lower()
        if explicit:
            return explicit
        return "gemini" if self.gemini_api_key.strip() else "ollama"

    @property
    def is_gemini_configured(self) -> bool:
        """Return True when Gemini API key and model are configured."""
        return bool(self.gemini_api_key.strip() and self.gemini_model.strip())

    @property
    def effective_search_provider(self) -> str:
        """Return the configured active search provider ('tavily', 'brave', or 'unconfigured')."""
        explicit = self.search_provider.strip().lower()
        if explicit == "tavily" and self.tavily_api_key.strip():
            return "tavily"
        if explicit == "brave" and self.brave_search_api_key.strip():
            return "brave"
        if not explicit:
            if self.tavily_api_key.strip():
                return "tavily"
            if self.brave_search_api_key.strip():
                return "brave"
        return "unconfigured"

    @property
    def is_web_search_configured(self) -> bool:
        """Return True when a live web search provider key is configured."""
        return self.effective_search_provider != "unconfigured"


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()


def validate_runtime_settings(settings: Settings) -> list[str]:
    """Validate environment configuration without ever exposing secret values."""
    errors: list[str] = []
    env = settings.environment.strip().lower()
    allowed_envs = {"development", "dev", "local", "staging", "production"}
    if env not in allowed_envs:
        errors.append(f"Unsupported ENVIRONMENT '{settings.environment}'. Expected one of {sorted(allowed_envs)}.")
        return errors

    provider = settings.effective_ai_provider
    allowed_providers = {"ollama", "gemini"}
    if provider not in allowed_providers:
        errors.append(
            f"Unsupported AI_PROVIDER '{settings.ai_provider}'. Expected one of {sorted(allowed_providers)}."
        )

    if env == "production":
        if not settings.supabase_url.strip().startswith("https://"):
            errors.append("Production requires SUPABASE_URL starting with https://.")
        if not settings.supabase_publishable_key.strip():
            errors.append("Production requires SUPABASE_PUBLISHABLE_KEY.")
        if not settings.effective_secret_key:
            errors.append("Production requires SUPABASE_SECRET_KEY (server-side only).")

        origins = settings.cors_origins_list
        origin_regex = settings.effective_cors_origin_regex
        if (not origins and not origin_regex) or any(
            o == "*" or "localhost" in o or "127.0.0.1" in o for o in origins
        ):
            errors.append("Production CORS_ORIGINS must list explicit trusted non-localhost origins (no '*').")

        if provider == "gemini":
            if not settings.gemini_api_key.strip():
                errors.append("Production with AI_PROVIDER=gemini requires GEMINI_API_KEY (server-side only).")
            if not settings.gemini_model.strip():
                errors.append("Production with AI_PROVIDER=gemini requires GEMINI_MODEL.")
        elif provider == "ollama":
            ollama_url = settings.ollama_base_url.strip().lower()
            if not ollama_url:
                errors.append("Production requires OLLAMA_BASE_URL.")
            elif ("localhost" in ollama_url or "127.0.0.1" in ollama_url) and not settings.allow_localhost_ollama:
                errors.append(
                    "Production rejects localhost OLLAMA_BASE_URL unless ALLOW_LOCALHOST_OLLAMA=true is explicitly set."
                )

    return errors
