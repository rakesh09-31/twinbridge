"""Phase 16.3: Project Discovery State, Intent Routing & Brief Engine for Client <-> Freelancer AI."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import re
from typing import Any

from app.services.ollama import sanitize_untrusted_text

REQUIREMENT_CATEGORIES: tuple[str, ...] = (
    "business_name",
    "business_type",
    "objective",
    "target_audience",
    "required_pages",
    "features",
    "design_preferences",
    "brand_colours",
    "reference_websites",
    "tech_preferences",
    "content_and_images",
    "payment_requirements",
    "integrations",
    "budget",
    "deadline",
    "additional_requirements",
)

_SLOT_LABELS: dict[str, str] = {
    "business_name": "Business / Brand Name",
    "business_type": "Business Type",
    "objective": "Project Objective / Scope",
    "target_audience": "Target Audience",
    "required_pages": "Required Pages / Screens",
    "features": "Core Features",
    "design_preferences": "Design Preferences",
    "brand_colours": "Brand Colours",
    "reference_websites": "Reference Websites",
    "tech_preferences": "Technology Preferences",
    "content_and_images": "Content & Images",
    "payment_requirements": "Payment Requirements",
    "integrations": "Integrations",
    "budget": "Proposed Budget",
    "deadline": "Expected Deadline",
    "additional_requirements": "Additional Requirements",
}

_CATEGORY_PRIORITIES: dict[str, list[str]] = {
    "restaurant_website": [
        "business_name",
        "objective",
        "features",
        "payment_requirements",
        "required_pages",
        "design_preferences",
        "brand_colours",
        "content_and_images",
        "budget",
        "deadline",
    ],
    "ecommerce_website": [
        "business_name",
        "objective",
        "features",
        "payment_requirements",
        "required_pages",
        "integrations",
        "design_preferences",
        "budget",
        "deadline",
    ],
    "mobile_app": [
        "business_name",
        "objective",
        "features",
        "tech_preferences",
        "target_audience",
        "integrations",
        "design_preferences",
        "budget",
        "deadline",
    ],
    "video_editing": [
        "objective",
        "features",
        "content_and_images",
        "design_preferences",
        "deadline",
        "budget",
    ],
    "graphic_design": [
        "business_name",
        "objective",
        "design_preferences",
        "brand_colours",
        "reference_websites",
        "content_and_images",
        "deadline",
        "budget",
    ],
    "ai_chatbot": [
        "business_name",
        "objective",
        "features",
        "integrations",
        "tech_preferences",
        "budget",
        "deadline",
    ],
    "web_application": [
        "business_name",
        "objective",
        "features",
        "target_audience",
        "required_pages",
        "design_preferences",
        "integrations",
        "budget",
        "deadline",
    ],
}

_CATEGORY_LABELS: dict[str, str] = {
    "restaurant_website": "Restaurant Website",
    "ecommerce_website": "E-Commerce Platform",
    "mobile_app": "Mobile Application",
    "video_editing": "Video Editing Project",
    "graphic_design": "Graphic Design Project",
    "ai_chatbot": "AI Chatbot / Automation",
    "web_application": "Website / Web Application",
}

_GREETING_RE = re.compile(
    r"^\s*(?:hlo+|helo+|hello+|hi+|hey+|hy+|namaste|hola|greetings|good\s+(?:morning|afternoon|evening)|how\s+are\s+you)\s*[!?.]*\s*$",
    re.IGNORECASE,
)
_IDENTITY_RE = re.compile(
    r"\b(?:you\s+are\s+(?:my\s+|the\s+)?freelancer|are\s+you\s+(?:my\s+|the\s+)?(?:freelancer|human|real\s+person|bot|ai)|"
    r"am\s+i\s+(?:chatting|talking|speaking)\s+(?:with|to)\s+(?:the\s+real|a\s+human|human|actual)|"
    r"who\s+are\s+you|is\s+this\s+(?:the\s+real|an?\s+ai))\b",
    re.IGNORECASE,
)
_ACCEPTANCE_RE = re.compile(
    r"\b(?:is\s+(?:the\s+|this\s+|my\s+)?project\s+accepted|did\s+\w+\s+accept|has\s+\w+\s+accepted|"
    r"have\s+you\s+accepted|was\s+my\s+project\s+accepted|did\s+she\s+accept|did\s+he\s+accept|"
    r"is\s+it\s+confirmed\s+by\s+the\s+freelancer)\b",
    re.IGNORECASE,
)
_STOP_DISCOVERY_RE = re.compile(
    r"\b(?:stop\s+(?:discovery|asking|questions)|pause\s+questions|no\s+more\s+questions|enough\s+questions)\b",
    re.IGNORECASE,
)
_BRIEF_REQUEST_RE = re.compile(
    r"\b(?:show|generate|create|summarize|prepare|give\s+me)\s+(?:the\s+|a\s+)?(?:project\s+)?brief\b|"
    r"\bsummarize\s+(?:our|my|the)\s+(?:project|requirements)\b",
    re.IGNORECASE,
)
_CONFIRM_BRIEF_RE = re.compile(
    r"^\s*(?:yes|yep|yeah|correct|looks\s+good|sounds\s+good|confirmed?|approve|approved|save\s+(?:it|the\s+brief|brief)|perfect|that\s+works)\b",
    re.IGNORECASE,
)
_MODIFY_BRIEF_RE = re.compile(
    r"\b(?:change|update|edit|modify|add|remove|replace|instead|actually|correction)\b",
    re.IGNORECASE,
)
_CAPABILITY_RE = re.compile(
    r"\b(?:what\s+are\s+your\s+main\s+skills|what\s+(?:technologies|tech|stack|tools)\s+does|"
    r"working\s+approach|working\s+style|preferred\s+technologies|portfolio|previous\s+work|"
    r"main\s+skills|experience\s+in|does\s+\w+\s+(?:know|use|prefer)|tell\s+me\s+about)\b",
    re.IGNORECASE,
)
_PROJECT_CUE_RE = re.compile(
    r"\b(?:websit\w*|web\s*site|web\s*app|webapp|portal|landing\s+page|restaur\w+|resturant|cafe|bakery|"
    r"e-?commerce|ecom\w*|online\s+store|mobile\s+app\w*|android\s+app|ios\s+app|"
    r"ai\s+chatbot|chat\s*bot|video\s+edit\w*|vedio\s+edit\w*|graphic\s+design\w*|logo\s+design)\b",
    re.IGNORECASE,
)
_BUILD_INTENT_RE = re.compile(
    r"\b(?:need|want|looking\s+for|build|develop\w*|create|make|design\w*|hire|require|set\s*up)\b",
    re.IGNORECASE,
)
_BUDGET_RE = re.compile(
    r"(?:₹|\$|€|£|\b(?:inr|usd|eur|rs|rupees|dollars|budget|cost|price|pricing)\b\s*[:=]?\s*[0-9,]+(?:\s*[kKlLmM])?|"
    r"[0-9,]+(?:\s*[kKlLmM])?\s*(?:inr|usd|eur|rs|rupees|dollars|bucks)\b|"
    r"\bbudget\b[^.\n]{1,40})",
    re.IGNORECASE,
)
_DEADLINE_RE = re.compile(
    r"(?:\b(?:within|in|by)\s+(?:\d+\s+(?:day|days|week|weeks|month|months)|next\s+\w+|end\s+of\s+\w+)|"
    r"\bdeadline\b[^.\n]{1,45}|\btimeline\b[^.\n]{1,45})",
    re.IGNORECASE,
)

_BANNED_PHRASES_RE = re.compile(
    r"(?:i\s+don['’]?t\s+have\s+any\s+doubts\s+about\s+your\s+project|"
    r"yes,?\s*i\s+am\s+(?:your|the)\s+(?:human\s+)?freelancer|"
    r"i\s+am\s+your\s+freelancer\s+for\s+this\s+project|"
    r"as\s+your\s+freelancer,?\s+i\s+personally)",
    re.IGNORECASE,
)


def default_discovery_state(project_id: str, freelancer_id: str, freelancer_name: str = "Freelancer") -> dict[str, Any]:
    """Return an empty persistent ProjectDiscoveryState for one (client, project, freelancer) thread."""
    return {
        "project_id": project_id,
        "freelancer_id": freelancer_id,
        "freelancer_name": freelancer_name,
        "intent": "general_question",
        "project_detected": False,
        "project_category": "",
        "project_label": "",
        "collected": {slot: ([] if slot in ("required_pages", "features", "integrations", "additional_requirements") else None) for slot in REQUIREMENT_CATEGORIES},
        "missing_requirements": [],
        "questions_asked": [],
        "client_answers": [],
        "discovery_stage": "idle",  # idle | collecting | brief_ready | brief_confirmed | stopped
        "brief_ready": False,
        "brief_confirmed": False,
        "discovery_stopped": False,
        "pending_slot": None,
        "project_brief": None,
        "turn_count": 0,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def detect_project_category(text: str) -> tuple[str, str] | None:
    """Detect normalized project category and display label even with typos or informal phrasing."""
    lowered = (text or "").lower()
    if any(k in lowered for k in ("restaur", "resturant", "cafe", "bistro", "bakery", "dining", "food ordering", "menu")):
        return "restaurant_website", _CATEGORY_LABELS["restaurant_website"]
    if any(k in lowered for k in ("ecommerce", "e-commerce", "ecom", "online store", "online shop", "shopify", "woo")):
        return "ecommerce_website", _CATEGORY_LABELS["ecommerce_website"]
    if any(k in lowered for k in ("mobile app", "android app", "ios app", "flutter", "react native", "apk")):
        return "mobile_app", _CATEGORY_LABELS["mobile_app"]
    if any(k in lowered for k in ("video edit", "vedio edit", "reels edit", "youtube edit", "premiere", "after effects", "video editor")):
        return "video_editing", _CATEGORY_LABELS["video_editing"]
    if any(k in lowered for k in ("graphic design", "logo design", "brand identity", "poster design", "figma design", "graphic designer")):
        return "graphic_design", _CATEGORY_LABELS["graphic_design"]
    if any(k in lowered for k in ("chatbot", "chat bot", "ai agent", "ai bot", "voice bot", "whatsapp bot")):
        return "ai_chatbot", _CATEGORY_LABELS["ai_chatbot"]
    if any(k in lowered for k in ("websit", "webst", "web site", "webapp", "web app", "landing page", "portfolio site", "portal")):
        return "web_application", _CATEGORY_LABELS["web_application"]
    if re.search(r"\b(?:an?|the|mobile)\s+app\b", lowered) and _BUILD_INTENT_RE.search(lowered):
        return "mobile_app", _CATEGORY_LABELS["mobile_app"]
    return None


def classify_freelancer_chat_intent(
    message: str,
    state: dict[str, Any],
    freelancer_name: str,
) -> str:
    """Determine conversational intent for Client <-> Freelancer AI without losing discovery state."""
    clean = (message or "").strip()
    lowered = clean.lower()
    first_name = (freelancer_name or "").strip().split()[0].lower() if freelancer_name else ""

    if _STOP_DISCOVERY_RE.search(lowered):
        return "stop_discovery"

    if _GREETING_RE.match(clean):
        return "greeting"

    if _IDENTITY_RE.search(lowered) or (first_name and re.search(rf"\bare\s+you\s+{re.escape(first_name)}\b", lowered)):
        return "identity_question"

    if _ACCEPTANCE_RE.search(lowered):
        return "acceptance_status"

    if state.get("discovery_stage") == "brief_ready":
        if _CONFIRM_BRIEF_RE.search(clean) and not _MODIFY_BRIEF_RE.search(lowered):
            return "brief_confirmation"
        if _MODIFY_BRIEF_RE.search(lowered) or _BUDGET_RE.search(clean) or _DEADLINE_RE.search(clean):
            return "brief_modification"

    if _BRIEF_REQUEST_RE.search(lowered):
        return "brief_request"

    # Explicit freelancer capability/profile query (without initiating a new build ask)
    if _CAPABILITY_RE.search(lowered) and not (_BUILD_INTENT_RE.search(lowered) and _PROJECT_CUE_RE.search(lowered)):
        return "freelancer_capability"

    # Explicit budget / deadline mention
    has_budget = bool(_BUDGET_RE.search(clean))
    has_deadline = bool(_DEADLINE_RE.search(clean))

    # General standalone question (do not hijack into requirement slot or overwrite pending_slot)
    if (
        re.match(r"^\s*(?:what\s+is|what\s+are|who\s+is|why\s+|how\s+does|how\s+do|explain\s+|define\s+|difference\s+between)\b", lowered)
        and not _PROJECT_CUE_RE.search(lowered)
        and not has_budget
        and not has_deadline
    ):
        return "general_question"

    # Active pending clarification takes priority over incidental words like "the website"
    if state.get("project_detected") and state.get("discovery_stage") in ("collecting", "brief_ready") and not state.get("discovery_stopped"):
        if (state.get("pending_slot") == "payment_requirements" and "?" not in clean) or (
            any(k in lowered for k in ("through the website", "online payment", "whatsapp", "phone", "upi", "cod", "cash on delivery"))
            and not _BUILD_INTENT_RE.search(lowered)
        ):
            return "project_clarification"
        if has_budget or has_deadline:
            return "budget_deadline"

    # Explicit project request (website, app, restaurant, editor, chatbot, etc.)
    cat_hit = detect_project_category(clean)
    if cat_hit is not None or (_BUILD_INTENT_RE.search(lowered) and _PROJECT_CUE_RE.search(lowered)):
        if state.get("project_detected") and state.get("discovery_stage") == "collecting":
            if cat_hit and (cat_hit[0] == state.get("project_category") or cat_hit[0] == "web_application"):
                return "project_clarification"
        return "project_request"

    # Budget / deadline mention
    if has_budget or has_deadline:
        return "budget_deadline"

    # General standalone question (do not hijack into requirement slot or overwrite pending_slot)
    if (
        re.match(r"^\s*(?:what\s+is|what\s+are|who\s+is|why\s+|how\s+does|how\s+do|explain\s+|define\s+|difference\s+between)\b", lowered)
        and not _PROJECT_CUE_RE.search(lowered)
        and not _BUDGET_RE.search(clean)
        and not _DEADLINE_RE.search(clean)
    ):
        return "general_question"

    # Ongoing active discovery: treat concise answers/choices as project clarification
    if state.get("project_detected") and state.get("discovery_stage") in ("collecting", "brief_ready") and not state.get("discovery_stopped"):
        if state.get("pending_slot") or len(clean.split()) <= 25:
            return "project_clarification"
        return "project_clarification"

    if "?" in clean and not _PROJECT_CUE_RE.search(lowered):
        return "general_question"

    return "general_question"


def _add_unique(target: list[str], value: str) -> None:
    clean = sanitize_untrusted_text(value, 160).strip(" .,-")
    if not clean:
        return
    if clean.lower() not in {t.lower() for t in target}:
        target.append(clean)


def extract_and_merge_requirements(
    *,
    message: str,
    intent: str,
    state: dict[str, Any],
) -> tuple[dict[str, Any], list[str]]:
    """Extract structured client project requirements from latest turn and merge into discovery state."""
    next_state = deepcopy(state)
    clean = sanitize_untrusted_text(message, 1500)
    lowered = clean.lower()
    collected: dict[str, Any] = next_state.setdefault("collected", {})
    for slot in ("required_pages", "features", "integrations", "additional_requirements"):
        if not isinstance(collected.get(slot), list):
            collected[slot] = []

    newly_captured: list[str] = []
    next_state["intent"] = intent
    next_state["turn_count"] = int(next_state.get("turn_count") or 0) + 1
    next_state.setdefault("client_answers", []).append(
        {"turn": str(next_state["turn_count"]), "message": clean[:300]}
    )
    next_state["client_answers"] = next_state["client_answers"][-30:]

    if intent == "stop_discovery":
        next_state["discovery_stopped"] = True
        next_state["discovery_stage"] = "stopped"
        next_state["pending_slot"] = None
        next_state["updated_at"] = datetime.now(timezone.utc).isoformat()
        return next_state, newly_captured

    # Detect project category if not set, or if client explicitly switches to a more specific project type
    cat_hit = detect_project_category(clean)
    if cat_hit and (
        not next_state.get("project_detected")
        or (intent == "project_request" and cat_hit[0] != "web_application")
    ):
        cat_key, cat_label = cat_hit
        next_state["project_detected"] = True
        next_state["project_category"] = cat_key
        next_state["project_label"] = cat_label
        if cat_key == "restaurant_website" and not collected.get("business_type"):
            collected["business_type"] = "Restaurant / Food Business"
        if cat_key == "video_editing" and not collected.get("objective"):
            vid_types = [
                v
                for v in ("youtube shorts", "instagram reels", "reels", "shorts", "youtube", "promo", "wedding", "podcast", "ad")
                if v in lowered
            ]
            if vid_types:
                collected["objective"] = f"Edit {', '.join(dict.fromkeys(vid_types))} videos"
                newly_captured.append("objective")
        if next_state.get("discovery_stage") == "idle":
            next_state["discovery_stage"] = "collecting"
    elif intent == "project_request" and not next_state.get("project_detected"):
        next_state["project_detected"] = True
        next_state["project_category"] = "web_application"
        next_state["project_label"] = "Custom Digital Project"
        if next_state.get("discovery_stage") == "idle":
            next_state["discovery_stage"] = "collecting"

    pending_slot = next_state.get("pending_slot")

    # 1. Explicit Business / Brand Name extraction or pending_slot capture
    name_match = re.search(
        r"\b(?:named|called|name\s+is|restaurant\s+name\s+is|business\s+name\s+is|brand\s+is)\s+[\"']?([A-Za-z0-9 &'\-]{2,60})[\"']?",
        clean,
        re.IGNORECASE,
    )
    if name_match:
        collected["business_name"] = name_match.group(1).strip(" .")
        newly_captured.append("business_name")
    elif pending_slot == "business_name" and intent in ("project_clarification", "brief_modification") and not _CAPABILITY_RE.search(lowered):
        candidate = clean.strip(" .!\"'")
        if 2 <= len(candidate) <= 70 and not any(w in lowered for w in ("what skills", "not sure", "skip")):
            collected["business_name"] = candidate
            newly_captured.append("business_name")

    # 2. Website Type / Objective clarification via pending_slot or inline phrasing
    feature_keywords = {
        "online food ordering": "Online food ordering",
        "online ordering": "Online food ordering",
        "food ordering": "Online food ordering",
        "menu": "Restaurant menu",
        "table reservation": "Table reservations",
        "table booking": "Table reservations",
        "reservations": "Table reservations",
        "cart": "Shopping cart",
        "checkout": "Checkout flow",
        "authentication": "User login / authentication",
        "dashboard": "Order / admin management",
        "order management": "Order management",
        "contact": "Customer contact information",
        "reviews": "Customer reviews",
        "gallery": "Photo gallery",
        "search": "Search & filtering",
        "booking": "Booking system",
    }
    for kw, label in feature_keywords.items():
        if kw in lowered:
            _add_unique(collected["features"], label)
            if "features" not in newly_captured:
                newly_captured.append("features")

    if pending_slot == "objective" and intent in ("project_clarification", "brief_modification"):
        collected["objective"] = f"{next_state.get('project_label') or 'Project'}: {clean[:200]}"
        newly_captured.append("objective")
        if next_state.get("project_category") == "restaurant_website":
            _add_unique(collected["required_pages"], "Home page")
            _add_unique(collected["required_pages"], "Contact page")
            if "menu" in lowered:
                _add_unique(collected["required_pages"], "Menu page")
            if "order" in lowered:
                _add_unique(collected["required_pages"], "Online ordering page")
                _add_unique(collected["features"], "Order management")

    # 3. Payment requirements extraction
    payment_cues = (
        "online payment",
        "upi",
        "stripe",
        "razorpay",
        "paypal",
        "card",
        "credit card",
        "debit card",
        "whatsapp",
        "phone",
        "cash on delivery",
        "cod",
        "pay at pickup",
        "cash",
    )
    found_payments = [cue for cue in payment_cues if cue in lowered]
    if found_payments:
        collected["payment_requirements"] = ", ".join(dict.fromkeys(found_payments))
        newly_captured.append("payment_requirements")
    elif pending_slot == "payment_requirements" and intent in ("project_clarification", "brief_modification"):
        collected["payment_requirements"] = clean[:200]
        newly_captured.append("payment_requirements")

    # 4. Required Pages
    page_cues = ("home page", "homepage", "about", "menu", "contact", "gallery", "checkout", "reservations", "blog", "admin")
    for pg in page_cues:
        if pg in lowered:
            _add_unique(collected["required_pages"], pg.title())
    if pending_slot == "required_pages" and intent == "project_clarification":
        for part in re.split(r"[,/&]|\band\b", clean):
            if part.strip():
                _add_unique(collected["required_pages"], part.strip())
        newly_captured.append("required_pages")

    # 5. Design Preferences & Brand Colours
    design_cues = ("dark", "light", "minimal", "modern", "clean", "classic", "luxury", "traditional", "vibrant", "warm", "cozy")
    matched_designs = [d for d in design_cues if re.search(rf"\b{d}\b", lowered)]
    if matched_designs:
        collected["design_preferences"] = clean[:200] if len(clean) < 120 else ", ".join(matched_designs)
        newly_captured.append("design_preferences")
    elif pending_slot == "design_preferences" and intent in ("project_clarification", "brief_modification"):
        collected["design_preferences"] = clean[:200]
        newly_captured.append("design_preferences")

    colour_match = re.findall(
        r"\b(?:red|crimson|maroon|gold|amber|orange|yellow|green|emerald|teal|cyan|blue|navy|purple|violet|pink|black|white|cream|beige|brown)\b|#[0-9a-fA-F]{3,6}",
        clean,
        re.IGNORECASE,
    )
    if colour_match or pending_slot == "brand_colours":
        if colour_match:
            collected["brand_colours"] = ", ".join(dict.fromkeys(c.lower() for c in colour_match))
            newly_captured.append("brand_colours")
        elif pending_slot == "brand_colours" and intent == "project_clarification":
            collected["brand_colours"] = clean[:120]
            newly_captured.append("brand_colours")

    # 6. Content & Images
    if pending_slot == "content_and_images" and intent == "project_clarification":
        collected["content_and_images"] = clean[:200]
        newly_captured.append("content_and_images")
    elif any(k in lowered for k in ("our own photos", "have photos", "have menu", "need photos", "stock images", "need logo")):
        collected["content_and_images"] = clean[:200]
        newly_captured.append("content_and_images")

    # 7. Technology Preferences & Integrations
    tech_cues = ("react", "next.js", "nextjs", "typescript", "fastapi", "python", "django", "node", "wordpress", "shopify", "flutter", "react native", "ios", "android")
    found_tech = [t for t in tech_cues if t in lowered]
    if found_tech:
        collected["tech_preferences"] = ", ".join(dict.fromkeys(found_tech))
        newly_captured.append("tech_preferences")
    elif pending_slot == "tech_preferences" and intent == "project_clarification":
        collected["tech_preferences"] = clean[:160]
        newly_captured.append("tech_preferences")

    if pending_slot == "integrations" and intent == "project_clarification":
        _add_unique(collected["integrations"], clean[:160])
        newly_captured.append("integrations")
    elif any(k in lowered for k in ("whatsapp", "google maps", "zomato", "swiggy", "instagram", "stripe", "razorpay", "pos")):
        for k in ("WhatsApp", "Google Maps", "Zomato", "Swiggy", "Instagram", "Stripe", "Razorpay", "POS"):
            if k.lower() in lowered:
                _add_unique(collected["integrations"], k)

    # 8. Target Audience & Reference Websites
    if pending_slot == "target_audience" and intent == "project_clarification":
        collected["target_audience"] = clean[:160]
        newly_captured.append("target_audience")
    url_match = re.findall(r"https?://\S+", clean)
    if url_match:
        collected["reference_websites"] = ", ".join(url_match[:3])
        newly_captured.append("reference_websites")
    elif pending_slot == "reference_websites" and intent == "project_clarification":
        collected["reference_websites"] = clean[:200]
        newly_captured.append("reference_websites")

    # 9. Budget & Deadline (recorded as client proposals; never auto-approved)
    b_match = _BUDGET_RE.search(clean)
    if b_match:
        collected["budget"] = clean[:140] if len(clean) <= 140 else b_match.group(0).strip()
        newly_captured.append("budget")
    elif pending_slot == "budget" and intent in ("project_clarification", "budget_deadline"):
        collected["budget"] = clean[:140]
        newly_captured.append("budget")

    d_match = _DEADLINE_RE.search(clean)
    if d_match:
        collected["deadline"] = d_match.group(0).strip() if len(clean) > 140 else clean[:140]
        newly_captured.append("deadline")
    elif pending_slot == "deadline" and intent in ("project_clarification", "budget_deadline"):
        collected["deadline"] = clean[:140]
        newly_captured.append("deadline")

    if pending_slot == "features" and intent in ("project_clarification", "brief_modification") and "features" not in newly_captured:
        for part in re.split(r"[,;\n]+|\band\b", clean):
            if part.strip():
                _add_unique(collected["features"], part.strip())
        if collected["features"]:
            newly_captured.append("features")

    # Handle Brief Confirmation
    if intent == "brief_confirmation":
        next_state["brief_confirmed"] = True
        next_state["discovery_stage"] = "brief_confirmed"

    # Recompute missing requirements for the detected project category
    priority_slots = _CATEGORY_PRIORITIES.get(
        next_state.get("project_category") or "web_application",
        _CATEGORY_PRIORITIES["web_application"],
    )
    missing: list[str] = []
    for slot in priority_slots:
        val = collected.get(slot)
        if not val or (isinstance(val, list) and len(val) == 0):
            missing.append(slot)
    next_state["missing_requirements"] = missing

    # Check if we have enough details for a Structured Project Brief
    filled_count = sum(
        1
        for k, v in collected.items()
        if (isinstance(v, list) and len(v) > 0) or (isinstance(v, str) and v.strip())
    )
    if (
        not next_state.get("brief_confirmed")
        and next_state.get("project_detected")
        and not next_state.get("discovery_stopped")
        and (
            intent in ("brief_request", "brief_modification")
            or (filled_count >= 5 and len(next_state.get("questions_asked") or []) >= 3)
            or len(missing) <= 2
        )
    ):
        next_state["brief_ready"] = True
        next_state["discovery_stage"] = "brief_ready"
        next_state["pending_slot"] = None
        next_state["project_brief"] = build_structured_project_brief(next_state)
    elif next_state.get("brief_confirmed"):
        next_state["pending_slot"] = None
        next_state["project_brief"] = build_structured_project_brief(next_state)
    elif pending_slot and not _slot_value_is_empty(collected.get(pending_slot)):
        next_state["pending_slot"] = None

    next_state["updated_at"] = datetime.now(timezone.utc).isoformat()
    return next_state, list(dict.fromkeys(newly_captured))


def _slot_value_is_empty(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, list):
        return len(val) == 0
    return not str(val).strip()


def pick_next_discovery_question(state: dict[str, Any]) -> tuple[str | None, str | None]:
    """Select ONE relevant, non-duplicate next discovery question adapted to category & previous answers."""
    if not state.get("project_detected") or state.get("discovery_stopped"):
        return None, None
    if state.get("discovery_stage") in ("brief_ready", "brief_confirmed"):
        return None, None

    cat = state.get("project_category") or "web_application"
    collected = state.get("collected") or {}
    asked_slots = {
        str(q.get("slot") or "")
        for q in (state.get("questions_asked") or [])
        if isinstance(q, dict)
    }

    priority_slots = list(_CATEGORY_PRIORITIES.get(cat, _CATEGORY_PRIORITIES["web_application"]))

    # Adaptive branch: if online ordering was requested on restaurant/ecommerce, ask payment next!
    features_text = " ".join(str(f).lower() for f in (collected.get("features") or []))
    if ("order" in features_text or "shop" in features_text or "checkout" in features_text) and _slot_value_is_empty(
        collected.get("payment_requirements")
    ):
        if "payment_requirements" in priority_slots:
            priority_slots.remove("payment_requirements")
        priority_slots.insert(0, "payment_requirements")

    for slot in priority_slots:
        if not _slot_value_is_empty(collected.get(slot)):
            continue
        if slot in asked_slots:
            continue

        business = collected.get("business_name") or "your business"
        if cat == "restaurant_website":
            q_map = {
                "business_name": "What is your restaurant's name?",
                "objective": (
                    f"What type of website are you looking for for {business} — "
                    "(1) restaurant information & menu, (2) online food ordering, "
                    "(3) table reservations, or (4) a complete restaurant management website?"
                ),
                "features": f"Which key features should {business}'s website include (for example: menu showcase, online food ordering, table reservations, or customer reviews)?",
                "payment_requirements": "How should customers place orders: directly through the website with online payment, via WhatsApp, or by phone?",
                "required_pages": f"Which main pages do you want on {business}'s website (for example: Home, Menu, Order Online, Reservations, Contact)?",
                "design_preferences": f"What style or mood do you prefer for {business}'s design (for example: modern minimal, warm dining, dark elegance, or colourful)?",
                "brand_colours": f"Do you have specific brand colours or logo colours for {business}?",
                "content_and_images": "Will you provide the menu details and food photos, or would you like help preparing them?",
                "budget": "Do you have an approximate budget range in mind for this project? (Final pricing requires the freelancer's direct confirmation.)",
                "deadline": "What is your target launch timeline or expected deadline? (Final timelines will be confirmed by the freelancer.)",
            }
        elif cat == "video_editing":
            q_map = {
                "objective": "What kind of videos do you need edited (for example: YouTube videos, Instagram Reels/Shorts, promo ads, or event highlights)?",
                "features": "What approximate video duration and editing style (fast cuts, motion graphics, subtitles, colour grading) are you looking for?",
                "content_and_images": "How will raw footage be shared, and are voiceovers/music/brand assets ready?",
                "design_preferences": "Are there any reference creators or visual styles you want the edits to match?",
                "deadline": "When do you need the edited video delivered?",
                "budget": "What is your proposed budget range for this editing work?",
            }
        elif cat == "mobile_app":
            q_map = {
                "business_name": "What is the name of your app or business?",
                "objective": "What is the main goal of this mobile application and what problem will it solve for users?",
                "features": "What are the must-have screens or features for the first version?",
                "tech_preferences": "Which platforms do you want to target: Android, iOS, or cross-platform (Flutter / React Native)?",
                "target_audience": "Who is the primary target audience for this app?",
                "integrations": "Do you need any integrations such as push notifications, payments, maps, or backend APIs?",
                "design_preferences": "What look and feel do you prefer for the mobile UI?",
                "budget": "What is your approximate budget range for this app?",
                "deadline": "When are you hoping to launch the first version?",
            }
        else:
            q_map = {
                "business_name": "What is your business or project name?",
                "objective": f"What is the primary goal you want this {(_CATEGORY_LABELS.get(cat) or 'project').lower()} to achieve?",
                "features": "What core features or capabilities must be included in the first release?",
                "payment_requirements": "Do you need online payments or checkout, and which payment methods should be supported?",
                "required_pages": "Which main pages or sections do you need?",
                "target_audience": "Who are the primary users or customers for this project?",
                "design_preferences": "Do you have any design style or UI preferences (e.g. minimal, dark mode, bold)?",
                "brand_colours": "Do you have existing brand colours or visual guidelines?",
                "reference_websites": "Are there any reference websites or apps whose look or flow you like?",
                "tech_preferences": "Do you have any preferred technologies or frameworks, or should the freelancer recommend the best stack?",
                "content_and_images": "Will you provide the text, images, and branding assets?",
                "integrations": "Are any third-party integrations needed (such as WhatsApp, analytics, CRM, or payment gateways)?",
                "budget": "What is your proposed budget range for this project? (Final pricing requires the freelancer's confirmation.)",
                "deadline": "What is your target timeline or expected deadline? (Final dates require the freelancer's confirmation.)",
            }
        return slot, q_map.get(slot, f"Could you share your preference for {_SLOT_LABELS.get(slot, slot)}?")

    return None, None


def build_structured_project_brief(state: dict[str, Any]) -> dict[str, Any]:
    """Assemble an editable, human-reviewable Project Brief from collected discovery state."""
    collected = state.get("collected") or {}
    cat_label = state.get("project_label") or "Project"
    features = list(collected.get("features") or [])
    if not features and collected.get("required_pages"):
        features = [f"Page: {p}" for p in collected["required_pages"]]

    missing_labels = [
        _SLOT_LABELS.get(s, s.replace("_", " ").title())
        for s in (state.get("missing_requirements") or [])
        if s not in ("budget", "deadline") or not collected.get(s)
    ]
    return {
        "project": cat_label,
        "business": collected.get("business_name") or "To be confirmed",
        "business_type": collected.get("business_type") or "Not specified",
        "objective": collected.get("objective") or f"Build a {cat_label.lower()} meeting client requirements.",
        "features": features or ["Core functional setup (to be finalized)"],
        "required_pages": list(collected.get("required_pages") or []),
        "payment_requirements": collected.get("payment_requirements") or "To be confirmed",
        "design_preferences": collected.get("design_preferences") or "To be confirmed",
        "brand_colours": collected.get("brand_colours") or "To be confirmed",
        "budget": collected.get("budget") or "Not provided (requires freelancer approval)",
        "deadline": collected.get("deadline") or "Not provided (requires freelancer approval)",
        "pending_questions": missing_labels[:5],
        "confirmed_by_client": bool(state.get("brief_confirmed")),
        "note": "Requires both client confirmation and freelancer acceptance before work begins.",
    }


def format_project_brief_markdown(brief: dict[str, Any]) -> str:
    """Format a structured project brief in clean Markdown for chat display."""
    features_md = "\n".join(f"- {item}" for item in (brief.get("features") or []))
    pending = brief.get("pending_questions") or []
    pending_md = "\n".join(f"- {item}" for item in pending) if pending else "- None"
    return (
        "### PROJECT BRIEF\n\n"
        f"**Project:** {brief.get('project', 'Project')}\n\n"
        f"**Business:** {brief.get('business', 'To be confirmed')}\n\n"
        f"**Objective:** {brief.get('objective', '')}\n\n"
        f"**Features:**\n{features_md}\n\n"
        f"**Payment & Ordering:** {brief.get('payment_requirements', 'To be confirmed')}\n\n"
        f"**Design preferences:** {brief.get('design_preferences', 'To be confirmed')}\n\n"
        f"**Brand colours:** {brief.get('brand_colours', 'To be confirmed')}\n\n"
        f"**Proposed Budget:** {brief.get('budget', 'Not provided')}\n\n"
        f"**Expected Deadline:** {brief.get('deadline', 'Not provided')}\n\n"
        f"**Pending questions:**\n{pending_md}\n\n"
        "Does this project brief correctly describe what you need? Would you like to add or change anything?"
    )


def enforce_reply_safety_and_quality(
    *,
    reply: str,
    intent: str,
    freelancer_name: str,
    state: dict[str, Any],
    next_slot: str | None,
    next_question: str | None,
    project_status: str,
    previous_assistant_reply: str = "",
) -> str:
    """Ensure AI identity disclosure, zero banned canned phrases, and non-stalled discovery turns."""
    cleaned = sanitize_untrusted_text(reply or "", max_len=3500).strip()
    f_name = freelancer_name or "the freelancer"
    lowered = cleaned.lower()

    has_banned = bool(_BANNED_PHRASES_RE.search(lowered))
    repetitive_assist = (
        ("how can i assist you today" in lowered or "how can i help you today" in lowered)
        and state.get("turn_count", 0) > 1
        and intent != "greeting"
    )
    prev_clean = " ".join((previous_assistant_reply or "").lower().split())
    curr_clean = " ".join(lowered.split())
    repeated_verbatim = bool(prev_clean and curr_clean and (curr_clean == prev_clean or prev_clean in curr_clean))

    # Detect if the model accidentally asked an older already-asked question (e.g. restaurant's name when business_name is already collected)
    collected = state.get("collected") or {}
    asked_older_question = False
    for prev_q in (state.get("questions_asked") or [])[:-1]:
        if isinstance(prev_q, dict) and prev_q.get("slot") != next_slot:
            q_txt = str(prev_q.get("question") or "").lower().strip()
            if q_txt and len(q_txt) > 15 and q_txt in lowered:
                asked_older_question = True
                break
    if (
        next_slot != "business_name"
        and collected.get("business_name")
        and re.search(r"what\s+is\s+your\s+(?:restaurant|business)(?:'s)?\s+name\??", lowered)
    ):
        asked_older_question = True

    if intent == "identity_question":
        # Must explicitly state AI identity and NEVER agree that it is the human freelancer
        if has_banned or "ai assistant" not in lowered or re.search(r"^\s*yes\b", lowered):
            return (
                f"No — I'm {f_name}'s Personal AI Assistant, not {f_name} in person. "
                f"I can explain {f_name}'s documented skills and working preferences, collect your project requirements, "
                f"and prepare a structured project brief for {f_name} to review. "
                "How can I help with your project?"
            )

    if intent == "acceptance_status":
        if "ai" not in lowered or has_banned:
            status_str = (project_status or "open").replace("_", " ")
            return (
                f"As {f_name}'s AI assistant, I cannot accept or commit to projects on {f_name}'s behalf. "
                f"Your current workspace shows project status: **{status_str}** (with {f_name} connected on this project workspace). "
                "Any new scope, budget, deadline, or brief changes still require direct confirmation from you and "
                f"{f_name} in Human Chat."
            )

    if intent == "greeting" and (not cleaned or has_banned or "ai assistant" not in lowered):
        return (
            f"Hello! I'm {f_name}'s Personal AI Assistant. "
            f"I can tell you about {f_name}'s documented skills and working approach, or help organize your project requirements before sharing them with {f_name}. What would you like to build or ask about?"
        )

    if intent in ("project_request", "project_clarification", "budget_deadline") and (
        not cleaned or has_banned or repetitive_assist or repeated_verbatim or asked_older_question
    ):
        cat_label = (state.get("project_label") or "project").lower()
        collected = state.get("collected") or {}
        if intent == "project_request" and next_question:
            return (
                f"Absolutely! As {f_name}'s AI assistant, I can help gather your {cat_label} requirements before sharing them with {f_name}. "
                f"{next_question}"
            )
        if state.get("brief_ready") and state.get("project_brief"):
            return format_project_brief_markdown(state["project_brief"])
        ack_parts: list[str] = []
        if collected.get("business_name"):
            ack_parts.append(f"Got it — for **{collected['business_name']}**")
        if collected.get("budget") and intent == "budget_deadline":
            ack_parts.append(f"I've noted your proposed budget ({collected['budget']}), which {f_name} will review directly")
        if collected.get("deadline") and intent == "budget_deadline":
            ack_parts.append(f"I've recorded your target timeline ({collected['deadline']}) for {f_name}'s review")
        prefix = ". ".join(ack_parts) + ". " if ack_parts else "Understood — thank you for sharing that. "
        if next_question:
            return f"{prefix}{next_question}"
        return f"{prefix}Would you like me to summarize your Project Brief now?"

    # If the model forgot to include the discovery follow-up question when discovery is active
    if (
        intent in ("project_request", "project_clarification", "budget_deadline")
        and state.get("discovery_stage") == "collecting"
        and next_question
        and "?" not in cleaned
    ):
        cleaned = f"{cleaned.rstrip()}\n\n{next_question}"

    if intent == "brief_confirmation" and state.get("project_brief"):
        if "confirm" not in lowered and "brief" not in lowered:
            return (
                "Thank you! I have marked your Project Brief as **client-confirmed** and saved your requirements for this project. "
                f"{f_name} can now review the confirmed brief — work, budget, and timelines will only be finalized once {f_name} confirms directly."
            )

    if intent == "freelancer_capability":
        # Never claim skills if none exist or impersonate
        if has_banned:
            return f"I'm {f_name}'s Personal AI Assistant. Based on {f_name}'s documented profile, let me clarify what has been shared — anything outside documented records will need {f_name}'s direct confirmation."

    return cleaned
