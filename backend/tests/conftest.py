"""Shared pytest fixtures, including serialization for live local Ollama tests."""

from __future__ import annotations

import os
import tempfile
from collections.abc import Generator
import time

import pytest


@pytest.fixture(autouse=True)
def _default_test_ai_provider_to_ollama(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep legacy unit tests that instantiate Settings() isolated from backend/.env AI_PROVIDER=gemini."""
    monkeypatch.setenv("AI_PROVIDER", "ollama")


@pytest.fixture(autouse=True)
def _serialize_live_ollama_tests(request: pytest.FixtureRequest) -> Generator[None, None, None]:
    """Ensure live Ollama tests never run concurrently against the same local Ollama daemon."""
    if "live" not in request.node.name.lower():
        yield
        return

    lock_path = os.path.join(tempfile.gettempdir(), "twinbridge_live_ollama.lock")
    fh = open(lock_path, "a+b")
    try:
        if os.name == "nt":
            import msvcrt

            while True:
                try:
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    time.sleep(0.1)
        else:
            import fcntl

            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        try:
            if os.name == "nt":
                import msvcrt

                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        fh.close()
