"""Subphase 12.2: Configuration validation tests for development, staging, and production."""

from __future__ import annotations

from app.core.config import Settings, validate_runtime_settings


def test_development_configuration_passes_validation() -> None:
    s = Settings(
        environment="development",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_dev",
        supabase_secret_key="sb_secret_dev",
        cors_origins="http://localhost:5173",
        ollama_base_url="http://localhost:11434",
    )
    assert validate_runtime_settings(s) == []


def test_staging_configuration_passes_validation() -> None:
    s = Settings(
        environment="staging",
        supabase_url="https://staging.supabase.co",
        supabase_publishable_key="sb_publishable_stg",
        supabase_secret_key="sb_secret_stg",
        cors_origins="https://staging.twinbridge.example",
        ollama_base_url="https://ollama-staging.internal:11434",
    )
    assert validate_runtime_settings(s) == []


def test_production_rejects_missing_keys_localhost_cors_and_localhost_ollama() -> None:
    bad_prod = Settings(
        environment="production",
        supabase_url="",
        supabase_publishable_key="",
        supabase_secret_key="super-secret-value-999",
        cors_origins="http://localhost:5173,*",
        ollama_base_url="http://localhost:11434",
    )
    errors = validate_runtime_settings(bad_prod)
    assert len(errors) >= 4
    joined = " ".join(errors)
    assert "SUPABASE_URL" in joined
    assert "SUPABASE_PUBLISHABLE_KEY" in joined
    assert "CORS_ORIGINS" in joined
    assert "OLLAMA_BASE_URL" in joined
    assert "super-secret-value-999" not in joined


def test_production_accepts_valid_hardened_config_and_colocated_ollama_flag() -> None:
    good_prod = Settings(
        environment="production",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_publishable_prod",
        supabase_secret_key="sb_secret_prod",
        cors_origins="https://app.twinbridge.example",
        ollama_base_url="https://ai.internal.twinbridge.example",
    )
    assert validate_runtime_settings(good_prod) == []

    colocated_prod = Settings(
        environment="production",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_publishable_prod",
        supabase_secret_key="sb_secret_prod",
        cors_origins="https://app.twinbridge.example/",
        ollama_base_url="http://127.0.0.1:11434",
        allow_localhost_ollama=True,
    )
    assert colocated_prod.cors_origins_list == ["https://app.twinbridge.example"]
    assert validate_runtime_settings(colocated_prod) == []

    regex_prod = Settings(
        environment="production",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_publishable_prod",
        supabase_secret_key="sb_secret_prod",
        cors_origins="",
        cors_origin_regex=r"https://twinbridge-[a-z0-9-]+\.vercel\.app",
        ollama_base_url="https://ai.internal.twinbridge.example",
    )
    assert validate_runtime_settings(regex_prod) == []


def test_production_gemini_requires_key_and_model_without_requiring_ollama() -> None:
    good_gemini_prod = Settings(
        environment="production",
        ai_provider="gemini",
        gemini_api_key="test-key-never-logged",
        gemini_model="gemini-2.5-flash",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_publishable_prod",
        supabase_secret_key="sb_secret_prod",
        cors_origins="https://app.twinbridge.example",
        ollama_base_url="http://127.0.0.1:11434",
        allow_localhost_ollama=False,
    )
    assert validate_runtime_settings(good_gemini_prod) == []

    bad_gemini_prod = Settings(
        environment="production",
        ai_provider="gemini",
        gemini_api_key="",
        gemini_model="",
        supabase_url="https://prod.supabase.co",
        supabase_publishable_key="sb_publishable_prod",
        supabase_secret_key="sb_secret_prod",
        cors_origins="https://app.twinbridge.example",
    )
    errors = validate_runtime_settings(bad_gemini_prod)
    joined = " ".join(errors)
    assert "GEMINI_API_KEY" in joined
    assert "GEMINI_MODEL" in joined
    assert "OLLAMA_BASE_URL" not in joined


def test_invalid_ai_provider_is_rejected() -> None:
    s = Settings(
        environment="development",
        ai_provider="unknown_vendor",
    )
    errors = validate_runtime_settings(s)
    assert any("AI_PROVIDER" in e for e in errors)
