"""Tests validating the unified single-project Vercel configuration and FastAPI entrypoint."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import re

from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_root_api_app():
    entrypoint = REPO_ROOT / "api" / "index.py"
    assert entrypoint.exists(), "Root api/index.py must exist for unified Vercel deployment."
    spec = importlib.util.spec_from_file_location("twinbridge_vercel_entry", entrypoint)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.app


def test_root_vercel_json_routes_api_and_spa_cleanly() -> None:
    cfg_path = REPO_ROOT / "vercel.json"
    assert cfg_path.exists()
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))

    assert cfg["outputDirectory"] == "frontend/dist"
    assert "api/index.py" in cfg.get("functions", {})
    assert "buildCommand" in cfg and "frontend" in cfg["buildCommand"]

    rewrites = cfg.get("rewrites", [])
    assert len(rewrites) >= 3
    assert rewrites[0] == {"source": "/api/(.*)", "destination": "/api/index.py"}
    assert rewrites[1] == {"source": "/api", "destination": "/api/index.py"}

    spa_rule = rewrites[2]
    assert spa_rule["destination"] == "/index.html"
    spa_pattern = re.compile("^" + spa_rule["source"] + "$")

    # API & asset paths must NEVER match the SPA fallback
    assert spa_pattern.match("/api") is None
    assert spa_pattern.match("/api/") is None
    assert spa_pattern.match("/api/health") is None
    assert spa_pattern.match("/api/client/connected-freelancers") is None
    assert spa_pattern.match("/assets/index-abc123.js") is None

    # SPA routes MUST match the SPA fallback
    for route in (
        "/",
        "/login",
        "/client/dashboard",
        "/freelancer/dashboard",
        "/projects/123",
    ):
        assert spa_pattern.match(route) is not None, f"SPA rule did not match {route}"


def test_root_requirements_matches_backend_requirements() -> None:
    root_reqs = (REPO_ROOT / "requirements.txt").read_text(encoding="utf-8").strip().splitlines()
    backend_reqs = (REPO_ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8").strip().splitlines()
    assert root_reqs == backend_reqs


def test_unified_entrypoint_exposes_all_core_routes_and_json_404() -> None:
    app = _load_root_api_app()
    route_paths = set((app.openapi().get("paths") or {}).keys())

    expected_prefixes = (
        "/api/health",
        "/api/health/supabase",
        "/api/ai/health",
        "/api/auth/status",
        "/api/client/connected-freelancers",
        "/api/client/ai-twin",
        "/api/freelancer/ai",
        "/api/projects",
        "/api/conversations",
    )
    for prefix in expected_prefixes:
        assert any(p.startswith(prefix) for p in route_paths), f"Missing route prefix: {prefix}"

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "healthy"

        unknown = client.get("/api/does-not-exist-route")
        assert unknown.status_code == 404
        assert "application/json" in (unknown.headers.get("content-type") or "")
        assert unknown.json().get("detail") == "Not Found"

        unauth_connected = client.get("/api/client/connected-freelancers")
        assert unauth_connected.status_code in (401, 403)
