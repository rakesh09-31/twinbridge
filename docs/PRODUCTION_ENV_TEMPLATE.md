# TwinBridge AI — Production Environment Variable Reference

All variables listed below match the exact fields defined in `backend/app/core/config.py` (`Settings`) and `frontend/.env.example`.

---

## 1. Backend Environment Variables (`backend/.env` — Server-Side Only)

| Variable | Required in Prod | Purpose | Example / Placeholder |
|---|---|---|---|
| `APP_NAME` | No | Service display name | `TwinBridge AI Backend` |
| `APP_VERSION` | No | Service version | `0.1.0` |
| `ENVIRONMENT` | **Yes** | Runtime environment (`development` / `staging` / `production`) | `production` |
| `API_HOST` | No | Bind host | `0.0.0.0` |
| `API_PORT` | No | Bind port | `8000` |
| `CORS_ORIGINS` | **Yes** | Comma-separated or JSON list of trusted frontend origins | `https://app.twinbridge.example` |
| `SUPABASE_URL` | **Yes** | Production Supabase HTTPS URL | `https://<prod-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | **Yes** | Production Supabase publishable/anon key | `sb_publishable_<placeholder>` |
| `SUPABASE_SECRET_KEY` | **Yes** | Server-side secret key (never expose to frontend) | `sb_secret_<placeholder>` |
| `SUPABASE_SERVICE_ROLE_KEY` | Fallback | Legacy alias if `SUPABASE_SECRET_KEY` is unset | *(leave empty if `SUPABASE_SECRET_KEY` set)* |
| `OLLAMA_BASE_URL` | **Yes** | Reachable Ollama endpoint (non-localhost in prod unless co-located) | `https://ai-internal.twinbridge.example` |
| `OLLAMA_MODEL` | **Yes** | Primary AI model identifier | `qwen3:4b` |
| `OLLAMA_TIMEOUT` | No | Request timeout in seconds | `60` |
| `AI_TEMPERATURE` | No | Sampling temperature | `0.3` |
| `ALLOW_LOCALHOST_OLLAMA` | No | Set `true` only if Ollama runs on same production host | `false` |
| `TRANSCRIPTION_API_URL` | Optional | External audio transcription endpoint | `""` |
| `TRANSCRIPTION_API_KEY` | Optional | Transcription API key | `""` |
| `RESEND_API_KEY` | Optional | Resend email API key | `""` |
| `EMAIL_FROM_ADDRESS` | Optional | Verified sender email address | `""` |
| `RESEND_WEBHOOK_SECRET` | Optional | HMAC secret for Resend webhooks | `""` |
| `WHATSAPP_ACCESS_TOKEN` | Optional | Meta WhatsApp Cloud API token | `""` |
| `WHATSAPP_PHONE_NUMBER_ID` | Optional | Meta WhatsApp phone number ID | `""` |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Optional | Meta WhatsApp business account ID | `""` |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Optional | Meta webhook verification token | `""` |
| `WHATSAPP_APP_SECRET` | Optional | Meta app secret for HMAC-SHA256 webhook verification | `""` |
| `SEARCH_PROVIDER` | Optional | `tavily` or `brave` (empty = AI-only fallback) | `""` |
| `TAVILY_API_KEY` | Optional | Tavily API key | `""` |
| `BRAVE_SEARCH_API_KEY` | Optional | Brave Search API key | `""` |
| `SEARCH_TIMEOUT` | No | Search adapter timeout (seconds) | `15` |
| `SEARCH_MAX_RESULTS` | No | Max search results per category | `8` |
| `REPORT_STORAGE_BUCKET` | No | Private Supabase Storage bucket for PDFs | `project-reports` |
| `NOTIFICATION_MAX_RETRIES` | No | Bounded retry attempts for external notifications | `2` |

---

## 2. Frontend Environment Variables (`frontend/.env` — Browser-Safe Only)

| Variable | Required in Prod | Purpose | Example / Placeholder |
|---|---|---|---|
| `VITE_API_BASE_URL` | **Yes** | Public HTTPS URL of FastAPI backend | `https://api.twinbridge.example` |
| `VITE_APP_NAME` | No | Frontend display name | `TwinBridge AI` |
| `VITE_SUPABASE_URL` | **Yes** | Production Supabase HTTPS URL | `https://<prod-ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | **Yes** | Production Supabase publishable/anon key | `sb_publishable_<placeholder>` |

> **Security Rule:** Never store `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `WHATSAPP_*`, or search API keys in `VITE_*` variables.
