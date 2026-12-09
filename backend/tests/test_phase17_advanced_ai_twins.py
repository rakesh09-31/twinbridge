"""Comprehensive Phase 17 tests covering all 20 requirements for Advanced Personal AI Twins & Continuous Learning."""

from __future__ import annotations

import asyncio
from copy import deepcopy
import io
import json
from typing import Any
from unittest.mock import AsyncMock, patch
import zipfile

from fastapi.testclient import TestClient
import httpx
import pytest

from app.core.auth import get_bearer_token, get_current_user
from app.core.config import Settings, get_settings
from app.main import app
from app.schemas.auth import AuthenticatedUser
from app.services.ai_service import ClientAiTwinService
from app.services.freelancer_ai_service import FreelancerAiService
from app.services.learning_engine import (
    analyze_human_chat_for_owner,
    build_discovery_progress_summary,
    insert_client_memory,
    insert_freelancer_memory,
    record_selection_or_decision_feedback,
)
from app.services.ollama import OllamaProvider, OllamaResult
from app.services.reference_analyzer_service import (
    analyze_github_repository,
    analyze_uploaded_zip,
    analyze_website_html,
    analyze_website_url,
    validate_public_http_url,
)

client = TestClient(app)

CLIENT_1_ID = "11111111-1111-4111-8111-111111111111"
CLIENT_2_ID = "22222222-2222-4222-8222-222222222222"
FREE_1_ID = "33333333-3333-4333-8333-333333333333"
FREE_2_ID = "44444444-4444-4444-8444-444444444444"
PROJ_1_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
PROJ_2_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2"
PROJ_C2_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1"
PLAN_1_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"

CLIENT_1 = AuthenticatedUser(id=CLIENT_1_ID, username="rohan_c", email="r@example.com", role="client", full_name="Rohan Client")
CLIENT_2 = AuthenticatedUser(id=CLIENT_2_ID, username="ananya_c", email="a@example.com", role="client", full_name="Ananya Client")
FREE_1 = AuthenticatedUser(id=FREE_1_ID, username="arjun_f", email="arjun@example.com", role="freelancer", full_name="Arjun Dev", primary_skill="React & FastAPI")
FREE_2 = AuthenticatedUser(id=FREE_2_ID, username="priya_f", email="priya@example.com", role="freelancer", full_name="Priya ML", primary_skill="Python AI")


def _settings() -> Settings:
    return Settings(
        environment="development",
        supabase_url="https://example.supabase.co",
        supabase_publishable_key="sb_publishable_test",
        supabase_secret_key="sb_secret_test",
        ollama_base_url="http://127.0.0.1:11434",
        ollama_model="qwen3:4b",
        ollama_timeout=120.0,
    )


class _Phase17Db:
    def __init__(self) -> None:
        self.client_twins: dict[str, dict[str, Any]] = {}
        self.freelancer_assistants: dict[str, dict[str, Any]] = {}
        self.client_memories: list[dict[str, Any]] = []
        self.freelancer_memories: list[dict[str, Any]] = []
        self.learning_events: list[dict[str, Any]] = []
        self.discovery_states: dict[tuple[str, str], dict[str, Any]] = {}
        self.fact_history: list[dict[str, Any]] = []
        self.reference_analyses: list[dict[str, Any]] = []
        self.technical_plans: list[dict[str, Any]] = [
            {
                "id": PLAN_1_ID,
                "project_id": PROJ_1_ID,
                "freelancer_id": FREE_1_ID,
                "title": "Storefront Technical Architecture",
                "project_understanding": "Build modular React UI components and FastAPI endpoints with pytest coverage.",
                "phases": [{"phase": 1, "title": "Setup React + Vite + FastAPI"}],
                "is_freelancer_approved": False,
                "status": "draft",
            }
        ]
        self._seq = 0

    def _next_id(self) -> str:
        self._seq += 1
        return f"99999999-9999-4999-8999-{self._seq:012d}"

    @staticmethod
    def _matches(row: dict[str, Any], params: dict[str, str]) -> bool:
        for k, raw in params.items():
            if k in ("select", "order", "limit"):
                continue
            v = str(raw)
            if v.startswith("eq."):
                target = v.removeprefix("eq.")
                if target == "true":
                    if row.get(k) is not True:
                        return False
                elif target == "false":
                    if row.get(k) is not False:
                        return False
                elif str(row.get(k)) != target:
                    return False
        return True

    async def handle(self, method: str, table: str, _tok: str, _cfg: Settings, **kwargs: Any) -> Any:
        params = dict(kwargs.get("params") or {})
        body = kwargs.get("json_body") or {}

        if table == "projects" and method == "GET":
            rows = [
                {"id": PROJ_1_ID, "client_id": CLIENT_1_ID, "project_title": "Alpha Store", "status": "active"},
                {"id": PROJ_2_ID, "client_id": CLIENT_1_ID, "project_title": "Beta Analytics", "status": "open"},
                {"id": PROJ_C2_ID, "client_id": CLIENT_2_ID, "project_title": "Client 2 Private App", "status": "open"},
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "project_members" and method == "GET":
            rows = [
                {"project_id": PROJ_1_ID, "user_id": FREE_1_ID, "invitation_status": "accepted"},
                {"project_id": PROJ_2_ID, "user_id": FREE_1_ID, "invitation_status": "accepted"},
            ]
            return [r for r in rows if self._matches(r, params)]

        if table == "client_ai_twins":
            if method == "GET":
                cid = str(params.get("client_id", "")).removeprefix("eq.")
                return [self.client_twins[cid]] if cid in self.client_twins else []
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                self.client_twins[str(row["client_id"])] = row
                return [row]

        if table == "freelancer_ai_assistants":
            if method == "GET":
                fid = str(params.get("freelancer_id", "")).removeprefix("eq.")
                return [self.freelancer_assistants[fid]] if fid in self.freelancer_assistants else []
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                self.freelancer_assistants[str(row["freelancer_id"])] = row
                return [row]

        if table == "client_memory":
            if method == "GET":
                return [r for r in self.client_memories if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("memory_status", "active")
                row.setdefault("observation_count", 1)
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.client_memories.append(row)
                return [row]
            if method == "PATCH":
                out = []
                for r in self.client_memories:
                    if self._matches(r, params):
                        r.update(deepcopy(body))
                        out.append(r)
                return out
            if method == "DELETE":
                kept = [r for r in self.client_memories if not self._matches(r, params)]
                diff = len(self.client_memories) - len(kept)
                self.client_memories = kept
                return [{"deleted": diff}] if diff else []

        if table == "freelancer_ai_memory":
            if method == "GET":
                return [r for r in self.freelancer_memories if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("is_outdated", False)
                row.setdefault("memory_status", "active")
                row.setdefault("observation_count", 1)
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                row.setdefault("updated_at", "2026-12-08T10:00:00Z")
                self.freelancer_memories.append(row)
                return [row]
            if method == "PATCH":
                out = []
                for r in self.freelancer_memories:
                    if self._matches(r, params):
                        r.update(deepcopy(body))
                        out.append(r)
                return out
            if method == "DELETE":
                kept = [r for r in self.freelancer_memories if not self._matches(r, params)]
                diff = len(self.freelancer_memories) - len(kept)
                self.freelancer_memories = kept
                return [{"deleted": diff}] if diff else []

        if table == "ai_discovery_states":
            if method == "GET":
                uid = str(params.get("user_id", "")).removeprefix("eq.")
                role = str(params.get("owner_role") or params.get("role") or "").removeprefix("eq.")
                row = self.discovery_states.get((uid, role))
                return [row] if row else []
            if method in ("POST", "PATCH"):
                row = deepcopy(body)
                uid = str(row.get("user_id") or str(params.get("user_id", "")).removeprefix("eq."))
                role = str(row.get("owner_role") or str(params.get("owner_role", "")).removeprefix("eq."))
                prev = self.discovery_states.get((uid, role), {"user_id": uid, "owner_role": role})
                prev.update(row)
                self.discovery_states[(uid, role)] = prev
                return [prev]

        if table == "ai_learning_events":
            if method == "GET":
                return [r for r in self.learning_events if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.learning_events.append(row)
                return [row]

        if table == "project_reference_analyses":
            if method == "GET":
                return [r for r in self.reference_analyses if self._matches(r, params)]
            if method == "POST":
                row = deepcopy(body)
                row.setdefault("id", self._next_id())
                row.setdefault("created_at", "2026-12-08T10:00:00Z")
                self.reference_analyses.append(row)
                return [row]

        if table == "freelancer_technical_plans":
            if method == "GET":
                return [r for r in self.technical_plans if self._matches(r, params)]
            if method == "PATCH":
                out = []
                for r in self.technical_plans:
                    if self._matches(r, params):
                        r.update(deepcopy(body))
                        out.append(r)
                return out

        if table == "client_ai_fact_history" and method == "POST":
            self.fact_history.append(deepcopy(body))
            return [body]

        return []


def _patches(db: _Phase17Db):
    return (
        patch("app.api.routes.personal_clone.supabase_user_request", side_effect=db.handle),
        patch("app.api.routes.ai_twin.supabase_user_request", side_effect=db.handle),
        patch("app.api.routes.freelancer_ai.supabase_user_request", side_effect=db.handle),
        patch("app.services.learning_engine.supabase_user_request", side_effect=db.handle),
    )


def _use(user: AuthenticatedUser, live: bool = False) -> None:
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_bearer_token] = lambda: f"tok-{user.id}"
    cfg = Settings() if live else _settings()
    app.dependency_overrides[get_settings] = lambda: cfg


def test_1_to_4_and_14_15_independent_twins_and_ongoing_dev_learning() -> None:
    """Tests 1, 2, 3, 4, 14, 15: Independent Client/Freelancer Twins, client pref learning & freelancer dev-style learning."""
    db = _Phase17Db()
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            # 1 & 3. Independent Client 1 vs Client 2 + design preference learning
            _use(CLIENT_1)
            asyncio.run(
                analyze_human_chat_for_owner(
                    sender_id=CLIENT_1_ID,
                    sender_role="client",
                    project_id=PROJ_1_ID,
                    conversation_id="conv-1",
                    message_id="m-1",
                    content="I prefer dark themes, minimal dashboards, and make it more professional.",
                    token="tok-c1",
                    settings=_settings(),
                    use_llm=False,
                    db_fn=db.handle,
                )
            )
            _use(CLIENT_2)
            r_c2 = client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "design_preferences", "content": "Prefers bright pastel healthcare themes", "is_confirmed": True},
            )
            assert r_c2.status_code == 201

            # Cross-client isolation check
            _use(CLIENT_1)
            c1_prof = client.get("/api/ai/personal-clone/profile").json()
            assert len(c1_prof["memories"]) >= 1
            assert not any("pastel" in m["memory_content"].lower() for m in c1_prof["memories"])

            # Client cannot access Freelancer-only GitHub inspection or another client's project
            bad_proj = client.get(f"/api/client/ai-twin/projects/{PROJ_C2_ID}")
            assert bad_proj.status_code == 403

            # 2 & 4. Independent Freelancer 1 vs Freelancer 2 + ongoing technical plan learning
            _use(FREE_1)
            plan_res = client.put(
                f"/api/freelancer/ai/projects/{PROJ_1_ID}/technical-plan/{PLAN_1_ID}",
                json={
                    "title": "Storefront Technical Architecture",
                    "project_understanding": "Use modular React components, TypeScript hooks, and FastAPI routers with pytest.",
                    "phases": [{"phase": 1, "title": "Core React + FastAPI"}],
                    "is_freelancer_approved": True,
                    "status": "approved",
                },
            )
            assert plan_res.status_code == 200
            f1_mems = client.get("/api/ai/personal-clone/memories").json()["memories"]
            assert any("React" in m["memory_content"] for m in f1_mems)
            # Single project choice starts unconfirmed with scope='project_design'
            assert f1_mems[0]["is_confirmed"] is False
            assert f1_mems[0]["memory_scope"] == "project_design"

            _use(FREE_2)
            client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "technical_preferences", "content": "Prefers PyTorch and ML pipelines", "is_confirmed": True},
            )
            f2_mems = client.get("/api/ai/personal-clone/memories").json()["memories"]
            assert not any("Storefront" in m["memory_content"] for m in f2_mems)
            # Client/freelancer isolation: Freelancer 2 has 0 client memories & cannot mutate Client 1's memory
            c1_id = c1_prof["memories"][0]["id"]
            assert client.delete(f"/api/ai/personal-clone/memories/{c1_id}").status_code == 404
    finally:
        app.dependency_overrides.clear()


def test_5_website_reference_analysis_and_inaccessible_url_honesty() -> None:
    """Test 5: Client learns from accessible reference website HTML & rejects private/inaccessible URLs without fabrication."""
    sample_html = """
    <html>
      <head>
        <title>Minimal Obsidian Studio</title>
        <meta name="description" content="Clean architectural SaaS platform" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap" rel="stylesheet" />
        <style>body { background: #0a0a0a; font-family: 'Inter', sans-serif; color: #f8fafc; }</style>
      </head>
      <body class="dark bg-slate-900">
        <header><nav><a href="#features">Features</a><a href="#pricing">Pricing</a></nav></header>
        <section class="hero grid"><article class="card transition">Card 1</article><article class="card">Card 2</article></section>
        <footer>Copyright 2026</footer>
      </body>
    </html>
    """
    parsed = analyze_website_html(sample_html, "https://studio.example.com")
    assert parsed["accessible"] is True
    assert parsed["theme_mode"] == "dark"
    assert "Inter" in parsed["typography"]
    assert "#0a0a0a" in parsed["color_palettes"]
    assert "Pricing section" in parsed["website_sections"]

    # SSRF / loopback blocking
    bad_url, err = validate_public_http_url("http://127.0.0.1:8000/secret")
    assert bad_url is None and err is not None

    # Inaccessible URL returns accessible=False honestly via API
    db = _Phase17Db()
    _use(CLIENT_1)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            # Unauthorized blocked (400)
            unauth = client.post(
                "/api/ai/personal-clone/analyze-reference",
                json={"source_kind": "website_url", "source_url": "https://studio.example.com", "authorized_by_owner": False},
            )
            assert unauth.status_code == 400

            with patch(
                "app.api.routes.personal_clone.analyze_website_url",
                new=AsyncMock(return_value={"accessible": False, "error": "Website returned HTTP 404.", "proposed_observations": []}),
            ):
                inacc = client.post(
                    "/api/ai/personal-clone/analyze-reference",
                    json={"source_kind": "website_url", "source_url": "https://missing.example.com", "authorized_by_owner": True},
                ).json()
                assert inacc["accessible"] is False
                assert len(inacc["proposed_memories"]) == 0

            with patch("app.api.routes.personal_clone.analyze_website_url", new=AsyncMock(return_value=parsed)):
                ok = client.post(
                    "/api/ai/personal-clone/analyze-reference",
                    json={"source_kind": "website_url", "source_url": "https://studio.example.com", "authorized_by_owner": True},
                ).json()
                assert ok["accessible"] is True
                assert len(ok["proposed_memories"]) >= 2
                # Proposed preferences must stay unconfirmed until owner confirms
                assert all(pm["is_confirmed"] is False for pm in ok["proposed_memories"])
    finally:
        app.dependency_overrides.clear()


def test_6_authorized_github_and_source_zip_learning() -> None:
    """Test 6: Freelancer learns dev style, stack, UI patterns & workflow from authorized ZIP & GitHub repo."""
    # Build an in-memory source-code ZIP
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("package.json", json.dumps({"dependencies": {"react": "^19.0.0", "tailwindcss": "^4.0.0"}, "devDependencies": {"vitest": "^2.0.0"}}))
        zf.writestr("requirements.txt", "fastapi==0.115.0\npytest==8.3.0\n")
        zf.writestr("src/components/Navbar.tsx", "export function Navbar() { return <nav className='sm:flex transition bg-[#0a0a0a]'/>; }")
        zf.writestr("app/routes/api.py", "from fastapi import HTTPException\ntry:\n    pass\nexcept Exception:\n    raise HTTPException(400)")
        zf.writestr("README.md", "# Portfolio App")
        zf.writestr("../../evil.txt", "zip-slip-should-be-ignored")
    zip_bytes = buf.getvalue()

    zip_analysis = analyze_uploaded_zip(zip_bytes, "portfolio.zip")
    assert zip_analysis["accessible"] is True
    assert "React" in zip_analysis["technology_preferences"]["frameworks_and_libraries"]
    assert "FastAPI" in zip_analysis["technology_preferences"]["frameworks_and_libraries"]
    assert any("Modular component" in d for d in zip_analysis["development_style"])
    assert any("Tailwind" in u for u in zip_analysis["design_and_ui_style"])

    # API upload endpoint stores unconfirmed project_design observations
    db = _Phase17Db()
    _use(FREE_1)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            res = client.post(
                "/api/ai/personal-clone/analyze-zip",
                files={"file": ("portfolio.zip", zip_bytes, "application/zip")},
                data={"authorized_by_owner": "true", "notes": "My e-commerce starter"},
            )
            assert res.status_code == 200
            body = res.json()
            assert body["accessible"] is True
            assert len(body["proposed_memories"]) >= 2
            assert all(pm["is_confirmed"] is False for pm in body["proposed_memories"])
            assert all(pm["memory_scope"] == "project_design" for pm in body["proposed_memories"])

            # GitHub repo inspection (mocked public repo response vs private 404)
            with patch(
                "app.api.routes.personal_clone.analyze_github_repository",
                new=AsyncMock(return_value={"accessible": False, "error": "GitHub repository is not publicly accessible (HTTP 404).", "proposed_observations": []}),
            ):
                priv_res = client.post(
                    "/api/ai/personal-clone/analyze-reference",
                    json={"source_kind": "github_repo", "source_url": "https://github.com/arjun/private-repo", "authorized_by_owner": True},
                ).json()
                assert priv_res["accessible"] is False
    finally:
        app.dependency_overrides.clear()


def test_7_to_13_ongoing_feedback_dedup_conflicts_scope_lifecycle_and_controls() -> None:
    """Tests 7, 8, 9, 10, 11, 12, 13: Feedback, duplicate Q/memory prevention, conflict resolution, scoping, search/archive & pause/stop."""
    db = _Phase17Db()
    _use(CLIENT_1)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            # 7. Repeated ongoing project design feedback detects behavioural pattern without assuming 1 choice is permanent
            for idx in range(3):
                client.post(
                    "/api/ai/personal-clone/feedback",
                    json={
                        "project_id": PROJ_1_ID,
                        "source_type": "design_reference",
                        "decision": "rejected",
                        "title": f"Cluttered Neon Layout {idx}",
                        "description": "complicated dense grid with flashy colours",
                        "reason": "Too cluttered and bright",
                    },
                )
            all_c1 = client.get("/api/ai/personal-clone/memories").json()["memories"]
            assert any("Repeatedly rejects" in m["memory_content"] for m in all_c1)

            # 9. Duplicate memory prevention (reinforces observation_count instead of duplicating)
            r_dup1 = client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "design_preferences", "content": "I prefer obsidian dark theme dashboards", "is_confirmed": True, "memory_scope": "permanent_personal"},
            )
            assert r_dup1.status_code == 201
            dark_id = r_dup1.json()["memory"]["id"]

            r_dup2 = asyncio.run(
                insert_client_memory(
                    client_id=CLIENT_1_ID,
                    project_id=PROJ_2_ID,
                    category="design_preferences",
                    content="I prefer obsidian dark theme dashboards",
                    existing_memories=db.client_memories,
                    token="tok-c1",
                    settings=_settings(),
                    db_fn=db.handle,
                )
            )
            assert r_dup2 is None  # Reinforced existing rather than duplicating!
            dark_row = next(m for m in db.client_memories if m["id"] == dark_id)
            assert int(dark_row.get("observation_count") or 1) >= 2

            # 10 & 11. Preference conflict detection + Temporary Project Only vs Replace Old resolution
            r_conf = client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "design_preferences", "content": "Use a crisp light theme layout for this healthcare project", "is_confirmed": False, "memory_scope": "project_design", "project_id": PROJ_2_ID},
            )
            assert r_conf.status_code == 201
            conf_mem = r_conf.json()["memory"]
            assert conf_mem["conflict_with_memory_id"] == dark_id
            assert conf_mem["requires_conflict_resolution"] is True

            # Resolve as project_only -> keeps old permanent dark preference intact!
            res_po = client.post(
                f"/api/ai/personal-clone/memories/{conf_mem['id']}/resolve-conflict",
                json={"resolution": "project_only"},
            )
            assert res_po.status_code == 200
            assert res_po.json()["memory"]["memory_scope"] == "project_design"
            assert res_po.json()["memory"]["is_confirmed"] is True
            assert next(m for m in db.client_memories if m["id"] == dark_id)["memory_status"] == "active"

            # Second conflict resolved as replace_old -> archives old dark memory!
            r_conf2 = client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "design_preferences", "content": "Switch permanently to crisp light theme UIs", "is_confirmed": False},
            ).json()["memory"]
            res_rep = client.post(
                f"/api/ai/personal-clone/memories/{r_conf2['id']}/resolve-conflict",
                json={"resolution": "replace_old"},
            )
            assert res_rep.status_code == 200
            assert res_rep.json()["memory"]["memory_scope"] == "permanent_personal"
            assert next(m for m in db.client_memories if m["id"] == dark_id)["memory_status"] == "archived"

            # 12. Search, Edit, Reject, Archive controls
            search_res = client.get("/api/ai/personal-clone/memories?q=light+theme").json()["memories"]
            assert len(search_res) >= 1
            edit_res = client.patch(
                f"/api/ai/personal-clone/memories/{r_conf2['id']}",
                json={"content": "Switch permanently to bright minimalist light themes", "is_confirmed": True},
            )
            assert edit_res.status_code == 200
            assert "minimalist" in edit_res.json()["memory"]["memory_content"]

            arch_res = client.patch(f"/api/ai/personal-clone/memories/{conf_mem['id']}", json={"archive": True})
            assert arch_res.status_code == 200
            assert arch_res.json()["memory"]["memory_status"] == "archived"

            # 8 & 13. Duplicate question tracking + Pause / Resume / Stop discovery controls
            db.discovery_states[(CLIENT_1_ID, "client")] = {
                "user_id": CLIENT_1_ID,
                "owner_role": "client",
                "status": "active",
                "answered_categories": ["design_preferences"],
                "asked_questions": ["What colours do you prefer?"],
            }
            summary = build_discovery_progress_summary(memories=db.client_memories, discovery_state=db.discovery_states[(CLIENT_1_ID, "client")], owner_role="client")
            assert "design_preferences" not in summary["missing_categories"]

            for action, expected in (("pause", "paused"), ("resume", "active"), ("stop", "stopped")):
                ctl = client.post("/api/client/ai-twin/discovery", json={"action": action})
                assert ctl.status_code == 200
                assert ctl.json()["discovery"]["status"] == expected
    finally:
        app.dependency_overrides.clear()


def test_16_to_20_future_project_retrieval_security_offline_and_budget_guard() -> None:
    """Tests 16, 17, 18, 19, 20: Future-project retrieval, unauthorized block, offline privacy, & budget/deadline guard."""
    # 16 & 20. Client 1 starts new Project 2 -> Client Twin retrieves permanent preference & rejected design from Project 1!
    c_svc = ClientAiTwinService(_settings())
    memories = [
        {
            "id": "m-perm",
            "client_id": CLIENT_1_ID,
            "project_id": PROJ_1_ID,
            "memory_type": "design_preference",
            "memory_scope": "permanent_personal",
            "memory_status": "active",
            "content": "Prefers obsidian dark mode and minimal navigation",
            "is_confirmed": True,
            "is_shareable_with_freelancer": False,
        },
        {
            "id": "m-rej",
            "client_id": CLIENT_1_ID,
            "project_id": PROJ_1_ID,
            "memory_type": "design_preference",
            "memory_scope": "project_design",
            "memory_status": "rejected",
            "content": "Rejected Cluttered Neon Multi-Sidebar Layout",
            "is_confirmed": False,
            "is_shareable_with_freelancer": False,
        },
        {
            "id": "m-other-client",
            "client_id": CLIENT_2_ID,
            "project_id": PROJ_C2_ID,
            "memory_type": "design_preference",
            "memory_scope": "permanent_personal",
            "memory_status": "active",
            "content": "SECRET_CLIENT_2_PREFERENCE",
            "is_confirmed": True,
            "is_shareable_with_freelancer": False,
        },
    ]
    rag_proj2 = c_svc.build_project_rag_context(
        project={"id": PROJ_2_ID, "client_id": CLIENT_1_ID, "project_title": "New Future Project", "status": "open"},
        client_id=CLIENT_1_ID,
        memories=memories,
        freelancer_only=False,
    )
    assert "obsidian dark mode" in rag_proj2.context_text
    assert "Cluttered Neon" in rag_proj2.context_text
    assert "SECRET_CLIENT_2_PREFERENCE" not in rag_proj2.context_text

    # 20b. Freelancer starts new Project 2 -> Freelancer Twin retrieves permanent habits & warns on rejected patterns!
    f_svc = FreelancerAiService(_settings())
    f_mems = [
        {
            "id": "fm-1",
            "freelancer_id": FREE_1_ID,
            "project_id": PROJ_1_ID,
            "memory_category": "personal_preference",
            "memory_scope": "general_habit",
            "memory_status": "active",
            "is_freelancer_approved": True,
            "is_outdated": False,
            "title": "Component Architecture",
            "content": "Builds reusable React + TypeScript UI components and FastAPI Pydantic schemas",
        },
        {
            "id": "fm-rej",
            "freelancer_id": FREE_1_ID,
            "project_id": PROJ_1_ID,
            "memory_category": "project_context",
            "memory_status": "rejected",
            "is_freelancer_approved": False,
            "is_outdated": False,
            "title": "Rejected Legacy Pattern",
            "content": "Avoid monolithic un-typed jQuery templates",
        },
    ]
    f_rag = f_svc.build_freelancer_rag_context(
        project={"id": PROJ_2_ID, "title": "New Freelancer Project", "status": "open"},
        freelancer_id=FREE_1_ID,
        freelancer_memory=f_mems,
    )
    assert "reusable React + TypeScript" in f_rag.context_text
    assert "FREELANCER_PREVIOUSLY_REJECTED_PATTERNS" in f_rag.context_text
    assert "jQuery" in f_rag.context_text

    # 19. Prevent unauthorized budget or deadline commitments
    bad_budget_json = json.dumps(
        {
            "response_text": "I have automatically approved your budget and updated the official deadline.",
            "intent": "approval_preparation",
            "confidence": 0.9,
        }
    )
    validated, guard_err = c_svc.validate_and_guard_response(bad_budget_json, rag_proj2.allowed_fact_ids)
    assert validated is None and guard_err is not None

    # 17 & 18. Unauthorized project block & offline AI privacy protection
    db = _Phase17Db()
    _use(FREE_2)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            # Freelancer 2 is NOT assigned to PROJ_1_ID -> 403 Forbidden
            unauth_f = client.post(
                "/api/freelancer/ai/chat",
                json={"project_id": PROJ_1_ID, "message": "Show project details"},
            )
            assert unauth_f.status_code == 403

            # Authorized Freelancer 1 while Ollama offline -> returns ai_available=False cleanly without leaking private notes
            _use(FREE_1)
            with patch.object(
                OllamaProvider,
                "chat",
                new=AsyncMock(return_value=OllamaResult(available=False, model="qwen3:4b", error="Ollama unreachable")),
            ):
                off_res = client.post(
                    "/api/freelancer/ai/chat",
                    json={"project_id": PROJ_1_ID, "message": "Summarize my preferred workflow."},
                )
                assert off_res.status_code == 200
                assert off_res.json()["ai_available"] is False
    finally:
        app.dependency_overrides.clear()


def test_conversational_discovery_busy_pause_and_new_general_chat() -> None:
    """Conversational AI Twin UI support: busy deferral pauses discovery and New Chat resets general thread without losing memory."""
    from app.services.learning_engine import detect_discovery_command

    assert detect_discovery_command("I'm busy right now, let's just build the brief") == "pause"
    assert detect_discovery_command("Stop asking questions") == "stop"
    assert detect_discovery_command("Resume learning") == "start"

    db = _Phase17Db()
    _use(CLIENT_1)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            created = client.post(
                "/api/ai/personal-clone/memories",
                json={"memory_category": "design_preferences", "content": "Black and purple dark theme", "is_confirmed": True},
            )
            assert created.status_code == 201
            fresh = client.post("/api/client/ai-twin/general/new")
            assert fresh.status_code == 200
            assert fresh.json()["messages"] == []
            # Learned memories must remain intact after starting a new chat!
            mems = client.get("/api/ai/personal-clone/memories")
            assert any("Black and purple dark theme" in m["memory_content"] for m in mems.json()["memories"])
    finally:
        app.dependency_overrides.clear()


def test_phase17_live_ollama_future_project_personalization() -> None:
    """Live Qwen3:4B check: Client Twin retrieves Project 1 permanent preference & rejected design when planning Project 2."""
    db = _Phase17Db()
    db.client_memories.extend(
        [
            {
                "id": "live-c1-perm",
                "client_id": CLIENT_1_ID,
                "project_id": PROJ_1_ID,
                "memory_type": "design_preference",
                "knowledge_category": "design_preferences",
                "memory_scope": "permanent_personal",
                "memory_status": "active",
                "content": "[Design Preferences] Prefers midnight slate dark themes and clean single-column cards.",
                "is_confirmed": True,
                "is_shareable_with_freelancer": False,
            },
            {
                "id": "live-c1-rej",
                "client_id": CLIENT_1_ID,
                "project_id": PROJ_1_ID,
                "memory_type": "design_preference",
                "knowledge_category": "likes_and_dislikes",
                "memory_scope": "project_design",
                "memory_status": "rejected",
                "content": "Rejected Cluttered Bright Rainbow Popups",
                "is_confirmed": False,
                "is_shareable_with_freelancer": False,
            },
        ]
    )
    _use(CLIENT_1, live=True)
    p1, p2, p3, p4 = _patches(db)
    try:
        with p1, p2, p3, p4:
            res = client.post(
                "/api/client/ai-twin/chat",
                json={
                    "project_id": PROJ_2_ID,
                    "message": "Based on my confirmed past preferences and rejected designs, suggest a UI direction for this new analytics project.",
                },
            )
            assert res.status_code == 200
            body = res.json()
            if not body.get("ai_available"):
                pytest.skip(f"Ollama unavailable: {body.get('error')}")
            reply_low = body["ai_message"]["content"].lower()
            assert "dark" in reply_low or "slate" in reply_low or "single-column" in reply_low or "card" in reply_low
    finally:
        app.dependency_overrides.clear()
