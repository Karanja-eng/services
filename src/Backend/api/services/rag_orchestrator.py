"""RAG + Model message orchestration for Fundi Studio."""
from __future__ import annotations

import os
from typing import Any, Dict, List

from api.services.rag_service import RagUnavailableError, get_rag_service

ENGINEERING_GUARDRAIL = (
    "Do NOT perform structural or engineering arithmetic independently, and do NOT "
    "fabricate structural calculation results. For any numerical engineering calculation, "
    "direct the user or tool call to Fundi Studio's deterministic backend calculators."
)


def should_autoinject() -> bool:
    return os.getenv("FUNDI_RAG_AUTOINJECT", "false").strip().lower() in {"1", "true", "yes", "on"}


def _extract_user_text(messages: List[Dict[str, Any]]) -> str:
    for msg in reversed(messages):
        if msg.get("role") != "user":
            continue
        content = msg.get("content")
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            parts = [
                p.get("text", "")
                for p in content
                if isinstance(p, dict) and p.get("type") == "text"
            ]
            return " ".join(parts).strip()
    return ""


def augment_messages(
    messages: List[Dict[str, Any]],
    k: int = 4,
    budget_chars: int = 5000,
) -> List[Dict[str, Any]]:
    """Retrieve relevant RAG context from the latest user message and prepend a system reference block."""
    query = _extract_user_text(messages)
    if not query:
        return list(messages)

    try:
        ctx = get_rag_service().context(
            query,
            k=max(1, min(int(k), 20)),
            budget=max(100, min(int(budget_chars), 12000)),
            expand=True,
        )
    except RagUnavailableError:
        return list(messages)

    context_text = (ctx.get("context") or "").strip()
    if not context_text:
        return list(messages)

    system_block = (
        "### FUNDI ENGINEERING REFERENCE CONTEXT\n"
        "Cite retrieved references using their exact bracketed IDs (e.g. [chunk_id]).\n"
        f"{ENGINEERING_GUARDRAIL}\n\n"
        f"{context_text}"
    )
    return [{"role": "system", "content": system_block}, *messages]
