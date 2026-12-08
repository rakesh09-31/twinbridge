"""
TwinBridge AI — Development-Only Demo Account Cleanup Script.

Requires explicit `--confirm-cleanup` flag and removes ONLY the demo accounts
tracked in `.demo_credentials.local.json`.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

import httpx

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.core.config import get_settings

CREDENTIALS_FILE = Path(__file__).resolve().parent / ".demo_credentials.local.json"


async def cleanup_demo_accounts() -> None:
    settings = get_settings()
    if settings.environment.strip().lower() not in {"development", "dev", "local"}:
        raise RuntimeError("SAFETY STOP: Refusing cleanup outside development environment.")
    if not CREDENTIALS_FILE.exists():
        print("No .demo_credentials.local.json file found; nothing to clean up.")
        return

    data = json.loads(CREDENTIALS_FILE.read_text(encoding="utf-8"))
    users = data.get("users") or {}
    secret = settings.effective_secret_key
    if not secret:
        raise RuntimeError("Missing SUPABASE_SECRET_KEY in backend/.env.")

    headers = {"apikey": secret, "Authorization": f"Bearer {secret}"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        for uname, info in users.items():
            uid = info.get("user_id")
            if not uid:
                continue
            resp = await client.delete(f"{settings.supabase_url}/auth/v1/admin/users/{uid}", headers=headers)
            print(f"Deleted demo user {uname} ({uid}): HTTP {resp.status_code}")

    CREDENTIALS_FILE.unlink(missing_ok=True)
    print("Demo cleanup complete.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--confirm-cleanup", action="store_true", help="Confirm removal of demo accounts.")
    args = parser.parse_args()
    if not args.confirm_cleanup:
        print("Pass --confirm-cleanup to remove demo accounts.")
        sys.exit(1)
    asyncio.run(cleanup_demo_accounts())
