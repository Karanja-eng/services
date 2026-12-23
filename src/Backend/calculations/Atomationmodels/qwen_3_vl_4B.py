"""Remote Qwen3-VL assistant router (/qwen_model/*), backed by central model_client."""
from __future__ import annotations

from typing import List, Optional

import httpx
from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from api.services.model_client import (
    ModelUnavailableError,
    build_user_message,
    model_client,
)
from api.services.rag_orchestrator import (
    ENGINEERING_GUARDRAIL,
    augment_messages,
    should_autoinject,
)

router = APIRouter()


class Prompt(BaseModel):
    text: str = ""
    images: Optional[List[str]] = None  # Base64 encoded images or data URLs
    mode: Optional[str] = "fast"       # "fast" or "thinking"
    adapter: Optional[str] = None      # Optional LoRA adapter ID


def preload_model():
    """No-op on Lenovo: model weights are hosted remotely on Google Colab."""
    return None


@router.get("/status")
async def get_status():
    """Check remote Colab model readiness without exposing credentials."""
    return await model_client.health()


@router.post("/generate_stream")
async def generate_stream(prompt: Prompt):
    user_msg = build_user_message(prompt.text, prompt.images)
    messages = [
        {
            "role": "system",
            "content": (
                "You are Fundi Studio's construction and structural engineering AI assistant. "
                f"{ENGINEERING_GUARDRAIL}"
            ),
        },
        user_msg,
    ]
    if should_autoinject():
        messages = augment_messages(messages, k=4, budget_chars=5000)

    async def stream():
        try:
            async for chunk in model_client.stream_chat(
                messages,
                adapter=prompt.adapter,
            ):
                yield chunk
        except ModelUnavailableError as exc:
            yield f"Error: {exc}\n"
        except httpx.HTTPError as exc:
            yield f"Error: Remote model request failed ({exc})\n"
        except Exception as exc:
            yield f"Error: {exc}\n"

    return StreamingResponse(stream(), media_type="text/plain")
