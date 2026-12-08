# TwinBridge AI — Deployment Environments Strategy

**Team:** Trikal | **Leader:** Palabindela Rakesh

---

## 1. Environment Matrix

| Aspect | Local Development | Staging / Testing | Production |
|---|---|---|---|
| `ENVIRONMENT` | `development` | `staging` | `production` |
| Supabase Project | `nwxyyaulglhazxkobrpb` (existing dev project) | Separate staging Supabase project *(not yet provisioned)* | Separate production Supabase project *(not yet provisioned)* |
| Demo Accounts & Projects | Preserved (`7` demo accounts, `3` demo projects) | Optional isolated test accounts only | **Forbidden** — never seed demo accounts |
| Dev Routes (`/api/dev/*`, `/dev/demo-*`) | Enabled | Disabled | Disabled (`404`) |
| OpenAPI `/docs`, `/redoc` | Enabled | Enabled | Disabled (`None`) |
| Ollama (`qwen3:4b`) | `http://localhost:11434` | Dedicated staging Ollama host | Secured private/co-located Ollama host |
| CORS Origins | `http://localhost:5173,http://127.0.0.1:5173` | Staging frontend HTTPS origin | Explicit production HTTPS origins only |

---

## 2. Strict Separation Rules
- Never connect staging or production to the development Supabase project (`nwxyyaulglhazxkobrpb`).
- Never copy development passwords or `.demo_credentials.local.json` into staging or production.
- Never place `SUPABASE_SECRET_KEY`, `RESEND_API_KEY`, `WHATSAPP_*`, or search provider keys in `VITE_*` frontend variables.
- Verify `.gitignore` excludes `.env`, `backend/.env`, `frontend/.env`, `*.local`, and `backend/scripts/.demo_credentials.local.json`.

---

## 3. Missing Resources Before Staging / Production Deployment
- Separate **Staging Supabase Project** (not yet created — requires user approval).
- Separate **Production Supabase Project** (not yet created — requires user approval).
- Remote/private **Ollama (`qwen3:4b`)** host for staging and production.
- Optional external provider credentials (`RESEND_API_KEY`, `WHATSAPP_ACCESS_TOKEN`, `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY`).
