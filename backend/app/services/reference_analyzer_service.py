"""Authorized Previous-Project, Website URL, GitHub Repository & Source ZIP Analyzer.

Provides strictly owner-authorized, read-only inspection of:
- Website URLs (HTML/CSS design tokens, layout sections, typography, colour palette)
- GitHub public repositories (metadata, file tree, manifests, code & UI patterns)
- Uploaded source-code ZIP archives (safe zip-slip/size guarded inspection)
- Project documents & screenshot descriptions

Never fabricates findings when a resource is inaccessible or binary-only without notes.
"""

from __future__ import annotations

from collections import Counter
from html.parser import HTMLParser
import io
import ipaddress
import json
import re
import socket
from typing import Any
from urllib.parse import urlparse
import zipfile

import httpx

from app.core.config import Settings
from app.services.ollama import sanitize_untrusted_text

MAX_HTML_BYTES = 512 * 1024
MAX_ZIP_BYTES = 10 * 1024 * 1024
MAX_ZIP_ENTRIES = 600
MAX_ZIP_UNCOMPRESSED = 15 * 1024 * 1024

_HEX_COLOR_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
_FONT_FAMILY_RE = re.compile(r"font-family\s*:\s*([^;}{]+)", re.IGNORECASE)
_GFONT_RE = re.compile(r"fonts\.googleapis\.com/css2?\?[^\"'>\s]*family=([^&\"'>\s]+)", re.IGNORECASE)
_GITHUB_REPO_RE = re.compile(r"^https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git|/.*)?/?$", re.IGNORECASE)


def validate_public_http_url(raw_url: str) -> tuple[str | None, str | None]:
    """Validate HTTP(S) URL and reject private/loopback/link-local SSRF targets."""
    clean = (raw_url or "").strip()
    if not clean:
        return None, "URL cannot be empty."
    parsed = urlparse(clean)
    if parsed.scheme not in ("http", "https"):
        return None, "Only http:// and https:// URLs are allowed."
    if parsed.username or parsed.password:
        return None, "URLs containing embedded credentials are not allowed."
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return None, "URL must include a valid hostname."
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.endswith((".local", ".internal", ".localhost")):
        return None, "Private or local network hostnames are blocked."

    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return None, "Private, loopback, or reserved IP addresses are blocked."
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos[:4]:
                addr = info[4][0]
                ip_obj = ipaddress.ip_address(addr.split("%")[0])
                if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
                    return None, "Resolved host points to a private or reserved network."
        except OSError:
            # DNS resolution failure will be caught cleanly on fetch as inaccessible
            pass

    return clean, None


class _PageStructureParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.in_title = False
        self.in_style = False
        self.in_nav = False
        self.title_parts: list[str] = []
        self.meta_description = ""
        self.style_blocks: list[str] = []
        self.nav_links: list[str] = []
        self.tags_count: Counter[str] = Counter()
        self.classes: list[str] = []
        self.headings: list[str] = []
        self._capture_heading = False
        self._heading_buf: list[str] = []
        self._in_a = False
        self._a_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        self.tags_count[t] += 1
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t == "title":
            self.in_title = True
        elif t == "style":
            self.in_style = True
        elif t == "nav":
            self.in_nav = True
        elif t in ("h1", "h2", "h3") and len(self.headings) < 15:
            self._capture_heading = True
            self._heading_buf = []
        elif t == "a" and self.in_nav and len(self.nav_links) < 15:
            self._in_a = True
            self._a_buf = []
        elif t == "meta":
            if attr_map.get("name", "").lower() == "description" and not self.meta_description:
                self.meta_description = attr_map.get("content", "")[:240]
        if attr_map.get("class"):
            self.classes.extend(attr_map["class"].split()[:25])

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self.in_title = False
        elif t == "style":
            self.in_style = False
        elif t == "nav":
            self.in_nav = False
        elif t in ("h1", "h2", "h3") and self._capture_heading:
            txt = " ".join("".join(self._heading_buf).split())
            if txt:
                self.headings.append(txt[:80])
            self._capture_heading = False
        elif t == "a" and self._in_a:
            txt = " ".join("".join(self._a_buf).split())
            if txt:
                self.nav_links.append(txt[:40])
            self._in_a = False

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_parts.append(data)
        elif self.in_style:
            self.style_blocks.append(data)
        if self._capture_heading:
            self._heading_buf.append(data)
        if self._in_a:
            self._a_buf.append(data)


def analyze_website_html(html_text: str, url: str) -> dict[str, Any]:
    """Extract verified structural, colour, typography, and layout signals from fetched HTML."""
    parser = _PageStructureParser()
    parser.feed(html_text[:MAX_HTML_BYTES])

    title = sanitize_untrusted_text(" ".join(parser.title_parts), 120)
    css_blob = "\n".join(parser.style_blocks) + "\n" + html_text[:MAX_HTML_BYTES]
    lower_html = html_text.lower()

    raw_colors = [c.lower() for c in _HEX_COLOR_RE.findall(css_blob)]
    top_colors = [c for c, _ in Counter(raw_colors).most_common(6)]

    fonts: list[str] = []
    for m in _GFONT_RE.findall(html_text):
        fonts.append(m.split(":")[0].replace("+", " "))
    for m in _FONT_FAMILY_RE.findall(css_blob):
        primary = m.split(",")[0].strip(" '\"")
        if primary and len(primary) < 40 and primary.lower() not in ("inherit", "sans-serif", "serif", "monospace"):
            fonts.append(primary)
    top_fonts = list(dict.fromkeys(fonts))[:5]

    class_blob = " ".join(parser.classes).lower()
    is_dark = any(tok in class_blob or tok in lower_html[:4000] for tok in ("dark", "#050505", "#0a0a0a", "#0f172a", "#111827", "bg-black", "bg-slate-9"))
    has_grid = "grid" in class_blob or "display: grid" in css_blob.lower() or "display:grid" in css_blob.lower()
    has_cards = "card" in class_blob or parser.tags_count["article"] >= 2
    has_animations = any(tok in class_blob or tok in css_blob.lower() for tok in ("animate", "transition", "@keyframes"))
    has_header = parser.tags_count["header"] > 0 or parser.tags_count["nav"] > 0
    has_footer = parser.tags_count["footer"] > 0

    sections: list[str] = []
    section_haystack = " ".join([class_blob, " ".join(parser.headings).lower(), " ".join(parser.nav_links).lower()])
    for kw, label in (
        ("pricing", "Pricing section"),
        ("testimonial", "Testimonials"),
        ("feature", "Features showcase"),
        ("portfolio", "Portfolio / Gallery"),
        ("menu", "Menu"),
        ("contact", "Contact section"),
        ("faq", "FAQ"),
        ("hero", "Hero banner"),
    ):
        if kw in section_haystack:
            sections.append(label)

    tech_hints: list[str] = []
    for cue, label in (
        ("tailwind", "Tailwind CSS"),
        ("__next", "Next.js"),
        ("react", "React"),
        ("vite", "Vite"),
        ("wp-content", "WordPress"),
        ("shopify", "Shopify"),
    ):
        if cue in lower_html:
            tech_hints.append(label)

    proposed_observations: list[dict[str, str]] = []
    theme_str = "Dark theme visual styling" if is_dark else "Light / bright theme visual styling"
    proposed_observations.append(
        {
            "category": "design_preferences",
            "content": f"Reference site ({url}) uses {theme_str}" + (f" with palette {', '.join(top_colors[:4])}" if top_colors else ""),
            "scope": "project_design",
        }
    )
    if top_fonts:
        proposed_observations.append(
            {
                "category": "design_preferences",
                "content": f"Reference typography uses font(s): {', '.join(top_fonts)}",
                "scope": "project_design",
            }
        )
    layout_parts = [
        p
        for p in (
            "header & navigation bar" if has_header else "",
            "grid-based layout" if has_grid else "",
            "card components" if has_cards else "",
            "subtle transitions/animations" if has_animations else "",
            "structured footer" if has_footer else "",
        )
        if p
    ]
    if layout_parts:
        proposed_observations.append(
            {
                "category": "design_preferences",
                "content": f"Reference layout includes: {', '.join(layout_parts)}",
                "scope": "project_design",
            }
        )
    if sections:
        proposed_observations.append(
            {
                "category": "project_preferences",
                "content": f"Reference website sections observed: {', '.join(sections)}",
                "scope": "project_design",
            }
        )

    return {
        "accessible": True,
        "source_url": url,
        "title": title or url,
        "meta_description": sanitize_untrusted_text(parser.meta_description, 220),
        "color_palettes": top_colors,
        "theme_mode": "dark" if is_dark else "light",
        "typography": top_fonts,
        "navigation_links": parser.nav_links[:10],
        "layout_patterns": layout_parts,
        "website_sections": sections,
        "headings": parser.headings[:8],
        "detected_tech_hints": tech_hints,
        "proposed_observations": proposed_observations,
    }


def analyze_codebase_inventory(
    *,
    source_label: str,
    file_paths: list[str],
    file_contents: dict[str, str],
) -> dict[str, Any]:
    """Extract verified development style, tech stack, UI style, and workflow observations from source files."""
    lower_paths = [p.lower() for p in file_paths]
    ext_counts = Counter(p.rsplit(".", 1)[-1].lower() for p in lower_paths if "." in p.rsplit("/", 1)[-1])

    languages: list[str] = []
    if ext_counts["ts"] + ext_counts["tsx"] > 0:
        languages.append("TypeScript")
    if ext_counts["js"] + ext_counts["jsx"] > 0:
        languages.append("JavaScript")
    if ext_counts["py"] > 0:
        languages.append("Python")
    if ext_counts["go"] > 0:
        languages.append("Go")
    if ext_counts["rs"] > 0:
        languages.append("Rust")
    if ext_counts["css"] + ext_counts["scss"] > 0:
        languages.append("CSS/SCSS")

    frameworks: list[str] = []
    databases: list[str] = []
    testing_tools: list[str] = []
    deployment_tools: list[str] = []

    pkg_json_text = next((v for k, v in file_contents.items() if k.lower().endswith("package.json")), "")
    if pkg_json_text:
        try:
            pkg = json.loads(pkg_json_text)
            deps = {**dict(pkg.get("dependencies") or {}), **dict(pkg.get("devDependencies") or {})}
            dep_keys = {k.lower() for k in deps.keys()}
            for name, label in (
                ("react", "React"),
                ("next", "Next.js"),
                ("vue", "Vue"),
                ("vite", "Vite"),
                ("tailwindcss", "Tailwind CSS"),
                ("express", "Express"),
                ("@supabase/supabase-js", "Supabase"),
                ("prisma", "Prisma"),
                ("axios", "Axios"),
            ):
                if name in dep_keys:
                    frameworks.append(label)
            for tname, tlabel in (("vitest", "Vitest"), ("jest", "Jest"), ("playwright", "Playwright"), ("cypress", "Cypress")):
                if tname in dep_keys:
                    testing_tools.append(tlabel)
        except ValueError:
            pass

    py_manifest = "\n".join(
        v for k, v in file_contents.items() if k.lower().endswith(("requirements.txt", "pyproject.toml"))
    ).lower()
    if py_manifest:
        for kw, label in (
            ("fastapi", "FastAPI"),
            ("django", "Django"),
            ("flask", "Flask"),
            ("pydantic", "Pydantic"),
            ("sqlalchemy", "SQLAlchemy"),
            ("supabase", "Supabase"),
            ("httpx", "httpx"),
        ):
            if kw in py_manifest:
                frameworks.append(label)
        if "pytest" in py_manifest:
            testing_tools.append("pytest")
        for db_kw, db_label in (("postgres", "PostgreSQL"), ("psycopg", "PostgreSQL"), ("supabase", "Supabase PostgreSQL"), ("mongodb", "MongoDB"), ("redis", "Redis")):
            if db_kw in py_manifest and db_label not in databases:
                databases.append(db_label)

    if any("dockerfile" in p or "docker-compose" in p for p in lower_paths):
        deployment_tools.append("Docker")
    if any("vercel.json" in p for p in lower_paths):
        deployment_tools.append("Vercel")
    if any(".github/workflows" in p for p in lower_paths):
        deployment_tools.append("GitHub Actions CI")
    if any(p.endswith(".sql") or "migrations/" in p for p in lower_paths):
        if "SQL Migrations" not in databases:
            databases.append("PostgreSQL / SQL Migrations")

    all_code = "\n".join(file_contents.values())
    has_components_dir = any("/components/" in p or p.startswith("components/") for p in lower_paths)
    has_services_dir = any("/services/" in p or p.startswith("services/") or "/routes/" in p for p in lower_paths)
    has_tests_dir = any("test" in p for p in lower_paths)
    has_error_handling = "try:" in all_code or "try {" in all_code or "HTTPException" in all_code
    has_reusable_hooks_or_utils = any("/utils/" in p or "/hooks/" in p for p in lower_paths)
    has_readme = any(p.endswith("readme.md") for p in lower_paths)

    ui_colors = [c for c, _ in Counter(_HEX_COLOR_RE.findall(all_code)).most_common(5)]
    has_responsive_tw = any(tok in all_code for tok in ("sm:", "md:", "lg:", "@media"))
    has_animations = any(tok in all_code for tok in ("transition", "animate-", "@keyframes"))

    dev_style: list[str] = []
    if has_components_dir:
        dev_style.append("Modular component-based UI folder structure (`components/`)")
    if has_services_dir:
        dev_style.append("Layered service & route separation (`services/` / `routes/`)")
    if has_reusable_hooks_or_utils:
        dev_style.append("Shared reusable utilities/hooks folder")
    if has_error_handling:
        dev_style.append("Explicit structured error handling (`try/except` / `HTTPException`)")
    if has_tests_dir or testing_tools:
        dev_style.append(f"Automated testing included ({', '.join(testing_tools) or 'test files present'})")

    ui_style: list[str] = []
    if "Tailwind CSS" in frameworks:
        ui_style.append("Utility-first styling with Tailwind CSS")
    if has_responsive_tw:
        ui_style.append("Responsive breakpoint layouts (`sm`/`md`/`lg` or media queries)")
    if has_animations:
        ui_style.append("Interactive transitions & animation states")
    if ui_colors:
        ui_style.append(f"Observed colour palette tokens: {', '.join(ui_colors)}")

    working_approach: list[str] = []
    if has_readme:
        working_approach.append("Documents project setup and overview in README")
    if has_tests_dir:
        working_approach.append("Verifies features with automated tests")
    if deployment_tools:
        working_approach.append(f"Configured deployment workflow ({', '.join(deployment_tools)})")

    tech_list = list(dict.fromkeys([*languages, *frameworks, *databases]))
    proposed_observations: list[dict[str, str]] = []
    if tech_list:
        proposed_observations.append(
            {
                "category": "technical_preferences",
                "content": f"Observed project stack in {source_label}: {', '.join(tech_list[:10])}",
                "scope": "project_design",
            }
        )
    if dev_style:
        proposed_observations.append(
            {
                "category": "working_style",
                "content": f"Observed development style in {source_label}: {'; '.join(dev_style[:4])}",
                "scope": "project_design",
            }
        )
    if ui_style:
        proposed_observations.append(
            {
                "category": "design_and_dev_choices",
                "content": f"Observed UI & design patterns in {source_label}: {'; '.join(ui_style[:4])}",
                "scope": "project_design",
            }
        )
    if working_approach:
        proposed_observations.append(
            {
                "category": "working_style",
                "content": f"Observed engineering workflow in {source_label}: {'; '.join(working_approach)}",
                "scope": "project_design",
            }
        )

    return {
        "accessible": True,
        "source_label": source_label,
        "file_count": len(file_paths),
        "development_style": dev_style,
        "technology_preferences": {
            "languages": languages,
            "frameworks_and_libraries": frameworks,
            "databases": databases,
            "testing_tools": testing_tools,
            "deployment_platforms": deployment_tools,
        },
        "design_and_ui_style": ui_style,
        "working_approach": working_approach,
        "proposed_observations": proposed_observations,
    }


async def analyze_website_url(
    url: str,
    *,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Fetch an authorized public website URL safely and inspect its layout, colour, & structure."""
    safe_url, err = validate_public_http_url(url)
    if err or not safe_url:
        return {
            "accessible": False,
            "error": err or "Invalid URL.",
            "proposed_observations": [],
        }

    own_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=12.0, follow_redirects=True)
    try:
        resp = await client.get(safe_url, headers={"User-Agent": "TwinBridge-AI-Reference-Analyzer/1.0"})
        if resp.status_code >= 400:
            return {
                "accessible": False,
                "source_url": safe_url,
                "error": f"Website returned HTTP {resp.status_code} and could not be inspected.",
                "proposed_observations": [],
            }
        final_host, redir_err = validate_public_http_url(str(resp.url))
        if redir_err or not final_host:
            return {
                "accessible": False,
                "source_url": safe_url,
                "error": redir_err or "Redirect destination blocked.",
                "proposed_observations": [],
            }
        content_type = resp.headers.get("content-type", "").lower()
        if "html" not in content_type and "text" not in content_type:
            return {
                "accessible": False,
                "source_url": safe_url,
                "error": f"URL returned non-HTML content ({content_type or 'unknown'}) and could not be parsed as a web page.",
                "proposed_observations": [],
            }
        return analyze_website_html(resp.text[:MAX_HTML_BYTES], safe_url)
    except Exception as exc:
        return {
            "accessible": False,
            "source_url": safe_url,
            "error": f"Could not connect to {safe_url}: {type(exc).__name__}",
            "proposed_observations": [],
        }
    finally:
        if own_client:
            await client.aclose()


async def analyze_github_repository(
    repo_url: str,
    *,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Fetch public GitHub repository metadata, tree, and key manifests (honestly rejects private/missing repos)."""
    safe_url, err = validate_public_http_url(repo_url)
    if err or not safe_url:
        return {"accessible": False, "error": err or "Invalid GitHub URL.", "proposed_observations": []}

    match = _GITHUB_REPO_RE.match(safe_url)
    if not match:
        return {
            "accessible": False,
            "error": "Please provide a valid public GitHub repository URL (https://github.com/<owner>/<repo>).",
            "proposed_observations": [],
        }
    owner, repo = match.group(1), match.group(2)
    api_base = f"https://api.github.com/repos/{owner}/{repo}"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "TwinBridge-AI-Repo-Inspector/1.0"}

    own_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=12.0, follow_redirects=True)
    try:
        meta_resp = await client.get(api_base, headers=headers)
        if meta_resp.status_code != 200:
            return {
                "accessible": False,
                "source_url": safe_url,
                "error": f"GitHub repository {owner}/{repo} is not publicly accessible (HTTP {meta_resp.status_code}).",
                "proposed_observations": [],
            }
        meta = meta_resp.json()
        branch = str(meta.get("default_branch") or "main")
        tree_resp = await client.get(f"{api_base}/git/trees/{branch}?recursive=1", headers=headers)
        file_paths: list[str] = []
        if tree_resp.status_code == 200:
            tree_items = tree_resp.json().get("tree") or []
            file_paths = [
                str(item.get("path"))
                for item in tree_items
                if isinstance(item, dict) and item.get("type") == "blob" and item.get("path")
            ][:400]

        file_contents: dict[str, str] = {}
        key_files = [
            p
            for p in file_paths
            if p.lower().endswith(("package.json", "pyproject.toml", "requirements.txt", "readme.md"))
        ][:5]
        code_samples = [
            p
            for p in file_paths
            if p not in key_files and p.lower().endswith((".tsx", ".ts", ".py", ".css"))
        ][:4]
        for path in [*key_files, *code_samples]:
            raw_url = f"https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{path}"
            f_resp = await client.get(raw_url, headers={"User-Agent": "TwinBridge-AI-Repo-Inspector/1.0"})
            if f_resp.status_code == 200:
                file_contents[path] = f_resp.text[:12000]

        analysis = analyze_codebase_inventory(
            source_label=f"GitHub:{owner}/{repo}",
            file_paths=file_paths,
            file_contents=file_contents,
        )
        analysis["source_url"] = safe_url
        analysis["primary_language"] = meta.get("language")
        analysis["repo_description"] = sanitize_untrusted_text(str(meta.get("description") or ""), 240)
        return analysis
    except Exception as exc:
        return {
            "accessible": False,
            "source_url": safe_url,
            "error": f"Unable to inspect GitHub repository {owner}/{repo}: {type(exc).__name__}",
            "proposed_observations": [],
        }
    finally:
        if own_client:
            await client.aclose()


def analyze_uploaded_zip(raw_bytes: bytes, filename: str) -> dict[str, Any]:
    """Safely inspect an uploaded source-code ZIP archive with zip-slip & size protection."""
    if not raw_bytes or len(raw_bytes) > MAX_ZIP_BYTES:
        return {
            "accessible": False,
            "source_label": filename,
            "error": "ZIP archive is empty or exceeds the 10 MB inspection limit.",
            "proposed_observations": [],
        }
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            infos = zf.infolist()
            if not infos or len(infos) > MAX_ZIP_ENTRIES:
                return {
                    "accessible": False,
                    "source_label": filename,
                    "error": f"ZIP contains {len(infos)} entries (allowed 1..{MAX_ZIP_ENTRIES}).",
                    "proposed_observations": [],
                }
            total_size = sum(max(0, i.file_size) for i in infos)
            if total_size > MAX_ZIP_UNCOMPRESSED:
                return {
                    "accessible": False,
                    "source_label": filename,
                    "error": "ZIP uncompressed size exceeds 15 MB safety limit.",
                    "proposed_observations": [],
                }
            file_paths: list[str] = []
            file_contents: dict[str, str] = {}
            for info in infos:
                name = info.filename.replace("\\", "/")
                if name.startswith("/") or ".." in name.split("/") or info.is_dir():
                    continue
                file_paths.append(name)
                low = name.lower()
                if (
                    low.endswith(("package.json", "pyproject.toml", "requirements.txt", "readme.md"))
                    or (len(file_contents) < 12 and low.endswith((".py", ".ts", ".tsx", ".js", ".jsx", ".css")))
                ):
                    with zf.open(info, "r") as handle:
                        data = handle.read(12000)
                        file_contents[name] = data.decode("utf-8", errors="ignore")

            if not file_paths:
                return {
                    "accessible": False,
                    "source_label": filename,
                    "error": "ZIP archive contains no readable source files.",
                    "proposed_observations": [],
                }
            return analyze_codebase_inventory(
                source_label=sanitize_untrusted_text(filename, 80),
                file_paths=file_paths,
                file_contents=file_contents,
            )
    except zipfile.BadZipFile:
        return {
            "accessible": False,
            "source_label": filename,
            "error": "Uploaded file is not a valid ZIP archive.",
            "proposed_observations": [],
        }


def analyze_project_document_or_notes(
    *,
    source_kind: str,
    source_label: str,
    text_content: str,
    owner_role: str,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Analyze uploaded project descriptions, documents, or screenshot notes without fabricating details."""
    _ = settings
    clean = sanitize_untrusted_text(text_content, 12000).strip()
    if len(clean) < 5:
        return {
            "accessible": False,
            "source_label": source_label,
            "error": (
                "No readable text/description was provided for this document or screenshot. "
                "Binary screenshot pixels are never fabricated — please include visual notes or HTML/CSS."
            ),
            "proposed_observations": [],
        }

    low = clean.lower()
    proposed: list[dict[str, str]] = []

    if owner_role == "client":
        design_traits: list[str] = []
        for cue in ("dark theme", "dark mode", "light theme", "minimal", "minimalist", "modern", "clean", "luxury", "professional", "card", "grid", "sticky header", "footer", "rounded button", "animation"):
            if cue in low:
                design_traits.append(cue)
        colors = _HEX_COLOR_RE.findall(clean)
        if design_traits or colors:
            proposed.append(
                {
                    "category": "design_preferences",
                    "content": (
                        f"From {source_label}: visual cues {', '.join(dict.fromkeys(design_traits))}"
                        + (f" (colours: {', '.join(colors[:4])})" if colors else "")
                    ).strip(),
                    "scope": "project_design",
                }
            )
        dislikes = re.findall(r"(?:don't like|dislike|avoid|hate|no)\s+([A-Za-z0-9 ,\-]{3,60})", clean, re.IGNORECASE)
        for d in dislikes[:3]:
            proposed.append(
                {
                    "category": "likes_and_dislikes",
                    "content": f"Avoid/dislike from {source_label}: {d.strip()}",
                    "scope": "project_design",
                }
            )
        if not proposed:
            proposed.append(
                {
                    "category": "project_preferences",
                    "content": f"Project reference summary ({source_label}): {clean[:220]}",
                    "scope": "temporary_project",
                }
            )
    else:
        tech_hits = [t for t in ("react", "typescript", "python", "fastapi", "next.js", "tailwind", "supabase", "postgresql", "docker", "pytest", "vitest") if t in low]
        if tech_hits:
            proposed.append(
                {
                    "category": "technical_preferences",
                    "content": f"From {source_label}: uses {', '.join(tech_hits)}",
                    "scope": "project_design",
                }
            )
        if not proposed:
            proposed.append(
                {
                    "category": "working_style",
                    "content": f"Project engineering notes ({source_label}): {clean[:220]}",
                    "scope": "project_design",
                }
            )

    return {
        "accessible": True,
        "source_kind": source_kind,
        "source_label": source_label,
        "excerpt": clean[:400],
        "proposed_observations": proposed,
    }
