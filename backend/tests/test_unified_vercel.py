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

    # Must use explicit builds + routes (never mix with legacy-incompatible rewrites/functions)
    assert "builds" in cfg and "routes" in cfg
    assert "rewrites" not in cfg and "functions" not in cfg

    builds_by_src = {b["src"]: b for b in cfg["builds"]}
    assert builds_by_src["api/index.py"]["use"] == "@vercel/python"
    assert builds_by_src["frontend/package.json"]["use"] == "@vercel/static-build"
    assert builds_by_src["frontend/package.json"]["config"]["distDir"] == "dist"

    routes = cfg["routes"]
    assert len(routes) == 4

    api_re = re.compile("^" + routes[0]["src"] + "$")
    assets_re = re.compile("^" + routes[1]["src"] + "$")
    root_file_re = re.compile("^" + routes[2]["src"] + "$")
    spa_re = re.compile("^" + routes[3]["src"] + "$")

    assert routes[0]["dest"] == "/api/index.py"
    assert routes[1]["dest"] == "/frontend/assets/$1"
    assert routes[2]["dest"] == "/frontend/$1"
    assert routes[3]["dest"] == "/frontend/index.html"

    def resolve(path: str) -> str:
        for rule, regex in (
            (routes[0], api_re),
            (routes[1], assets_re),
            (routes[2], root_file_re),
            (routes[3], spa_re),
        ):
            if regex.match(path):
                return rule["dest"]
        return ""

    # API routes MUST go to FastAPI
    assert resolve("/api") == "/api/index.py"
    assert resolve("/api/") == "/api/index.py"
    assert resolve("/api/health") == "/api/index.py"
    assert resolve("/api/client/connected-freelancers") == "/api/index.py"
    assert resolve("/api/does-not-exist") == "/api/index.py"

    # Static assets & root files MUST go to built frontend output
    assert resolve("/assets/index-abc123.js") == "/frontend/assets/$1"
    assert resolve("/favicon.ico") == "/frontend/$1"

    # SPA routes MUST go to frontend index.html
    for route in ("/", "/login", "/client/dashboard", "/freelancer/dashboard", "/projects/example-id"):
        assert resolve(route) == "/frontend/index.html", f"Unexpected dest for {route}"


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

        # In non-production environments, FastAPI docs/openapi must live under /api/*
        # so unified Vercel routing forwards them to the backend instead of SPA index.html.
        if app.docs_url is not None:
            assert app.docs_url == "/api/docs"
            assert app.openapi_url == "/api/openapi.json"
            docs = client.get("/api/docs")
            assert docs.status_code == 200
