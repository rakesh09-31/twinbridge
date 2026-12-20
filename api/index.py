"""Unified Vercel Python entrypoint exposing the existing TwinBridge AI FastAPI app."""

from pathlib import Path
import sys

_REPO_ROOT = Path(__file__).resolve().parents[1]
_BACKEND_DIR = str(_REPO_ROOT / "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from app.main import app  # noqa: E402,F401
