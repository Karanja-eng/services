"""LLM path, used only for questions no deterministic handler matches."""
from __future__ import annotations

import json
import logging
import os
from collections import Counter
from typing import AsyncIterator

import httpx

from .query_handlers import AssistantResponse, ModelSource, cache
from api.services.model_client import ModelUnavailableError, model_client
from api.services.rag_orchestrator import (
    ENGINEERING_GUARDRAIL,
    augment_messages,
    should_autoinject,
)

logger = logging.getLogger(__name__)

WARNING = "AI-generated — verify independently"
FALLBACK_MODEL = "claude-sonnet-4-6"
QWEN_MODEL = "karanjaWakaba/Qwen_bs8110_structural"
ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
MAX_TOKENS = 1024
TIMEOUT = httpx.Timeout(60.0, connect=5.0)
_COUNTED = ("wall", "column", "beam", "slab", "door", "window")


class AIModelError(RuntimeError):
    pass


async def build_model_summary(project_id: str, db: ModelSource) -> dict:
    rows = await cache.get(project_id, "entities", db)
    counts = Counter(r.get("entity_type") for r in rows)
    boq = cache.peek(project_id, "full_boq") or await db.cached_boq(project_id)
    return {
        "storey_count": len({r["storey"] for r in rows if r.get("storey")}),
        "total_floor_area_m2": round(
            sum(float(r.get("area_m2") or 0) for r in rows if r.get("entity_type") == "slab"), 2
        ),
        "element_counts": {f"{kind}s": counts[kind] for kind in _COUNTED},
        "total_cost_KES": sum(float(s["amount_KES"]) for s in boq["sections"]) if boq else 0,
        "has_structural_model": bool(await cache.get(project_id, "rebar_schedule", db))
        or counts["column"] + counts["beam"] > 0,
    }


def build_prompt(summary: dict, question: str) -> str:
    return f"""You are a construction AI assistant for a Kenyan building project.
Project summary: {json.dumps(summary)}
A total_cost_KES of 0 means the cost has not been computed.
User question: {question}
Answer concisely. Reference Kenya standards (BS8110, NCA, CSMM) where relevant.
Flag any calculation you cannot verify as 'verify independently'."""


async def _sse_data(response: httpx.Response) -> AsyncIterator[str]:
    async for line in response.aiter_lines():
        if line.startswith("data:"):
            yield line[5:].strip()


async def _stream_qwen(prompt: str, url: str) -> AsyncIterator[str]:
    """Stream from the central OpenAI-compatible remote model client."""
    messages = [
        {
            "role": "system",
            "content": f"You are Fundi Studio's BIM engineering assistant. {ENGINEERING_GUARDRAIL}",
        },
        {"role": "user", "content": prompt},
    ]
    if should_autoinject():
        messages = augment_messages(messages, k=4, budget_chars=5000)

    cfg = model_client.config()
    if cfg.configured and (url == cfg.base_url or url == cfg.chat_completions_url):
        try:
            async for chunk in model_client.stream_chat(messages, max_tokens=MAX_TOKENS):
                yield chunk
            return
        except ModelUnavailableError as exc:
            raise AIModelError(str(exc)) from exc

    headers = {"ngrok-skip-browser-warning": "true"}
    if key := (os.getenv("FUNDI_MODEL_API_KEY") or os.getenv("AI_MODEL_API_KEY")):
        headers["Authorization"] = f"Bearer {key}"
    body = {
        "model": os.getenv("FUNDI_MODEL_NAME") or os.getenv("AI_MODEL_NAME", QWEN_MODEL),
        "messages": messages,
        "max_tokens": MAX_TOKENS,
        "stream": True,
    }
    async with httpx.AsyncClient(timeout=TIMEOUT, verify=False) as client:
        async with client.stream("POST", url, json=body, headers=headers) as response:
            response.raise_for_status()
            async for data in _sse_data(response):
                if data == "[DONE]":
                    return
                choices = json.loads(data).get("choices") or [{}]
                if text := (choices[0].get("delta") or {}).get("content"):
                    yield text
    raise AIModelError("model stream ended early")


async def _stream_claude(prompt: str) -> AsyncIterator[str]:
    key = os.getenv("ANTHROPIC_API_KEY")
    if not key:
        raise AIModelError("ANTHROPIC_API_KEY is not set")
    body = {
        "model": FALLBACK_MODEL,
        "max_tokens": MAX_TOKENS,
        "messages": [{"role": "user", "content": prompt}],
        "stream": True,
    }
    headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        async with client.stream("POST", ANTHROPIC_URL, json=body, headers=headers) as response:
            response.raise_for_status()
            async for data in _sse_data(response):
                event = json.loads(data)
                if event["type"] == "content_block_delta" and event["delta"]["type"] == "text_delta":
                    yield event["delta"]["text"]
                elif event["type"] == "message_delta":
                    if event["delta"].get("stop_reason") == "max_tokens":
                        yield "\n\n[Answer cut off at the length limit]"
                elif event["type"] == "message_stop":
                    return
                elif event["type"] == "error":
                    raise AIModelError(event["error"].get("message", "stream error"))
    raise AIModelError("model stream ended early")


async def stream_ai_model(prompt: str) -> AsyncIterator[str]:
    """Qwen first when configured. Fall back only if it has produced no text."""
    cfg = model_client.config()
    url = cfg.chat_completions_url if cfg.enabled and cfg.configured else os.getenv("AI_MODEL_URL")
    if url:
        produced = False
        try:
            async for chunk in _stream_qwen(prompt, url):
                produced = True
                yield chunk
        except (httpx.HTTPError, ValueError, KeyError, AIModelError) as exc:
            if produced:
                raise AIModelError("model stream interrupted") from exc
            logger.warning("Qwen endpoint failed, using fallback: %s", exc)
        if produced:
            return
    try:
        async for chunk in _stream_claude(prompt):
            yield chunk
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise AIModelError("fallback model failed") from exc


async def call_ai_model(prompt: str) -> str:
    text = "".join([chunk async for chunk in stream_ai_model(prompt)])
    if not text:
        raise AIModelError("model returned no text")
    return text


async def handle_narrative(project_id: str, question: str, db: ModelSource) -> AssistantResponse:
    summary = await build_model_summary(project_id, db)
    text = await call_ai_model(build_prompt(summary, question))
    return AssistantResponse(answer_type="ai_narrative", payload={"text": text, "warning": WARNING})


def _event(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


async def stream_narrative(question: str, summary: dict) -> AsyncIterator[str]:
    produced = False
    try:
        async for chunk in stream_ai_model(build_prompt(summary, question)):
            produced = True
            yield _event({"type": "chunk", "text": chunk})
        if not produced:
            raise AIModelError("model returned no text")
        yield _event({"type": "done", "warning": WARNING})
    except AIModelError:
        logger.exception("narrative generation failed")
        yield _event({"type": "error", "message": "The AI model is unavailable. Try again."})
