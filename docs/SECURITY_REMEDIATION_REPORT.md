# TwinBridge AI — Subphase 12.1 Security Remediation Report

**Date:** 2026-12-06  
**Scope:** Confirmed security remediations applied during Subphase 12.1.

## Remediations Applied

1. **Production OpenAPI / Swagger Docs Disabled (`backend/app/main.py`)**
   - **Risk (Medium):** Interactive `/docs`, `/redoc`, and `/openapi.json` were previously exposed regardless of `ENVIRONMENT`.
   - **Fix:** Set `docs_url=None`, `redoc_url=None`, and `openapi_url=None` whenever `settings.environment.strip().lower() == "production"`.

2. **Explicit CORS Methods & Headers (`backend/app/main.py`)**
   - **Risk (Medium):** `allow_methods=["*"]` and `allow_headers=["*"]` were overly permissive.
   - **Fix:** Restricted to explicit methods `["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]` and explicit headers `["Authorization", "Content-Type", "Accept"]`.

## Verification After Remediation
- Re-ran full backend `pytest` suite (`.\.venv\Scripts\python.exe -m pytest -v`) and frontend TypeScript/build/unit test checks.
- Verified live Postgres RLS (`56/56` public tables protected), `SECURITY DEFINER` `search_path=public` (`10/10`), append-only audit/decision policies, and `4/4` private storage buckets (`public = false`).
