"""Central remote AI model client for Fundi Studio (Colab OpenAI-compatible worker).

Environment variables:
    FUNDI_MODEL_PROVIDER  (default: "colab")
    FUNDI_MODEL_BASE_URL  (e.g. "https://<tunnel>.ngrok-free.app" or ".../v1/chat/completions")
    FUNDI_MODEL_API_KEY   (optional Bearer token; never exposed in responses/logs)
    FUNDI_MODEL_NAME      (default: "fundi-qwen3-vl")
    FUNDI_MODEL_TIMEOUT   (default: "120" seconds)
    FUNDI_MODEL_ENABLED   (default: "true")

Falls back to legacy AI_MODEL_URL / AI_MODEL_API_KEY / AI_MODEL_NAME if
FUNDI_MODEL_BASE_URL is unset so existing BIM assistant tests continue to work.
"""
from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

logger = logging.getLogger(__name__)


class ModelUnavailableError(RuntimeError):
    """Raised when the remote model is disabled, unconfigured, or unreachable."""


@dataclass(frozen=True)
class ModelConfig:
    provider: str
    base_url: str
    api_key: str
    model_name: str
    timeout_s: float
    enabled: bool

    @property
    def configured(self) -> bool:
        return bool(self.base_url)

    @property
    def chat_completions_url(self) -> str:
        url = self.base_url.rstrip("/")
        if not url:
            return ""
        if url.endswith("/v1/chat/completions") or url.endswith("/chat/completions"):
            return url
        if url.endswith("/v1"):
            return f"{url}/chat/completions"
        return f"{url}/v1/chat/completions"

    @property
    def root_url(self) -> str:
        url = self.base_url.rstrip("/")
        for suffix in ("/v1/chat/completions", "/chat/completions", "/v1"):
            if url.endswith(suffix):
                return url[: -len(suffix)]
        return url


def _parse_bool(val: str | None, default: bool = True) -> bool:
    if val is None or val.strip() == "":
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def get_model_config() -> ModelConfig:
    provider = os.getenv("FUNDI_MODEL_PROVIDER", "colab").strip() or "colab"
    base_url = (os.getenv("FUNDI_MODEL_BASE_URL") or os.getenv("AI_MODEL_URL") or "").strip()
    api_key = (os.getenv("FUNDI_MODEL_API_KEY") or os.getenv("AI_MODEL_API_KEY") or "").strip()
    model_name = (
        os.getenv("FUNDI_MODEL_NAME")
        or os.getenv("AI_MODEL_NAME")
        or "fundi-qwen3-vl"
    ).strip()
    raw_timeout = (os.getenv("FUNDI_MODEL_TIMEOUT") or "120").strip()
    try:
        timeout_s = max(5.0, float(raw_timeout))
    except ValueError:
        timeout_s = 120.0
    enabled = _parse_bool(os.getenv("FUNDI_MODEL_ENABLED"), default=True)
    return ModelConfig(
        provider=provider,
        base_url=base_url,
        api_key=api_key,
        model_name=model_name,
        timeout_s=timeout_s,
        enabled=enabled,
    )


def _headers(cfg: ModelConfig) -> Dict[str, str]:
    hdrs: Dict[str, str] = {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
    }
    if cfg.api_key:
        hdrs["Authorization"] = f"Bearer {cfg.api_key}"
    return hdrs


def _normalize_image_url(raw: str) -> str:
    s = (raw or "").strip()
    if s.startswith("data:image/") or s.startswith("http://") or s.startswith("https://"):
        return s
    return f"data:image/jpeg;base64,{s}"


def build_user_message(text: str, images: Optional[List[str]] = None) -> Dict[str, Any]:
    """Build an OpenAI-compatible user message supporting optional base64/URL images."""
    clean_images = [img for img in (images or []) if isinstance(img, str) and img.strip()]
    if not clean_images:
        return {"role": "user", "content": text}
    content: List[Dict[str, Any]] = [{"type": "text", "text": text}]
    for img in clean_images:
        content.append({"type": "image_url", "image_url": {"url": _normalize_image_url(img)}})
    return {"role": "user", "content": content}


async def _sse_lines(response: httpx.Response) -> AsyncIterator[str]:
    async for line in response.aiter_lines():
        if not line:
            continue
        if line.startswith("data:"):
            yield line[5:].strip()


class RemoteModelClient:
    """Stateless async client reading fresh env config per call."""

    def config(self) -> ModelConfig:
        return get_model_config()

    async def health(self) -> Dict[str, Any]:
        cfg = self.config()
        base = {
            "provider": cfg.provider,
            "model": cfg.model_name,
            "configured": cfg.configured,
            "enabled": cfg.enabled,
            "streaming": True,
            "multimodal": True,
        }
        if not cfg.enabled:
            return {**base, "status": "disabled", "available": False, "detail": "Model integration disabled"}
        if not cfg.configured:
            return {
                **base,
                "status": "unconfigured",
                "available": False,
                "detail": "FUNDI_MODEL_BASE_URL is not set",
            }
        probe_urls = [f"{cfg.root_url}/health", f"{cfg.root_url}/v1/models"]
        timeout = httpx.Timeout(min(cfg.timeout_s, 10.0), connect=5.0)
        last_err = ""
        try:
            async with httpx.AsyncClient(timeout=timeout, verify=False) as client:
                for url in probe_urls:
                    try:
                        resp = await client.get(url, headers=_headers(cfg))
                        if resp.status_code == 200:
                            remote_info: Dict[str, Any] = {}
                            try:
                                remote_info = resp.json() if resp.content else {}
                            except ValueError:
                                remote_info = {}
                            return {
                                **base,
                                "status": "live",
                                "available": True,
                                "remote": {
                                    k: v
                                    for k, v in remote_info.items()
                                    if k in {"status", "model", "adapter", "active_adapter", "adapters", "device"}
                                },
                            }
                        last_err = f"HTTP {resp.status_code}"
                    except httpx.HTTPError as exc:
                        last_err = str(exc)
        except Exception as exc:  # pragma: no cover - defensive
            last_err = str(exc)
        return {
            **base,
            "status": "offline",
            "available": False,
            "detail": f"Remote model unreachable ({last_err or 'no response'})",
        }

    async def adapters(self) -> Dict[str, Any]:
        cfg = self.config()
        if not cfg.enabled or not cfg.configured:
            return {
                "available": False,
                "status": "disabled" if not cfg.enabled else "unconfigured",
                "active_adapter": None,
                "adapters": [],
            }
        timeout = httpx.Timeout(min(cfg.timeout_s, 10.0), connect=5.0)
        async with httpx.AsyncClient(timeout=timeout, verify=False) as client:
            for path in ("/v1/adapters", "/adapters", "/v1/models"):
                try:
                    resp = await client.get(f"{cfg.root_url}{path}", headers=_headers(cfg))
                    if resp.status_code != 200:
                        continue
                    data = resp.json()
                    if "adapters" in data:
                        return {
                            "available": True,
                            "status": "live",
                            "active_adapter": data.get("active_adapter"),
                            "adapters": data.get("adapters") or [],
                        }
                    if "data" in data and isinstance(data["data"], list):
                        ids = [item.get("id") for item in data["data"] if isinstance(item, dict) and item.get("id")]
                        return {
                            "available": True,
                            "status": "live",
                            "active_adapter": ids[0] if ids else None,
                            "adapters": ids,
                        }
                except (httpx.HTTPError, ValueError):
                    continue
        return {
            "available": False,
            "status": "offline",
            "active_adapter": None,
            "adapters": [],
        }

    async def stream_chat(
        self,
        messages: List[Dict[str, Any]],
        *,
        adapter: Optional[str] = None,
        max_tokens: int = 1024,
        temperature: float = 0.7,
    ) -> AsyncIterator[str]:
        cfg = self.config()
        if not cfg.enabled:
            raise ModelUnavailableError("Remote model is disabled (FUNDI_MODEL_ENABLED=false)")
        if not cfg.configured:
            raise ModelUnavailableError("Remote model is not configured (FUNDI_MODEL_BASE_URL is empty)")

        model_id = adapter.strip() if (adapter and adapter.strip()) else cfg.model_name
        payload: Dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": True,
        }
        if adapter and adapter.strip():
            payload["adapter"] = adapter.strip()

        timeout = httpx.Timeout(cfg.timeout_s, connect=5.0)
        async with httpx.AsyncClient(timeout=timeout, verify=False) as client:
            async with client.stream(
                "POST",
                cfg.chat_completions_url,
                json=payload,
                headers=_headers(cfg),
            ) as response:
                response.raise_for_status()
                produced = False
                async for data in _sse_lines(response):
                    if data == "[DONE]":
                        return
                    parsed = json.loads(data)
                    choices = parsed.get("choices") or [{}]
                    delta = choices[0].get("delta") or {}
                    text = delta.get("content")
                    if text:
                        produced = True
                        yield text
                if not produced:
                    raise ModelUnavailableError("Model stream ended without content")

    async def chat(
        self,
        messages: List[Dict[str, Any]],
        *,
        adapter: Optional[str] = None,
        max_tokens: int = 1024,
        temperature: float = 0.7,
    ) -> str:
        cfg = self.config()
        if not cfg.enabled:
            raise ModelUnavailableError("Remote model is disabled (FUNDI_MODEL_ENABLED=false)")
        if not cfg.configured:
            raise ModelUnavailableError("Remote model is not configured (FUNDI_MODEL_BASE_URL is empty)")

        model_id = adapter.strip() if (adapter and adapter.strip()) else cfg.model_name
        payload: Dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": False,
        }
        if adapter and adapter.strip():
            payload["adapter"] = adapter.strip()

        timeout = httpx.Timeout(cfg.timeout_s, connect=5.0)
        async with httpx.AsyncClient(timeout=timeout, verify=False) as client:
            resp = await client.post(
                cfg.chat_completions_url,
                json=payload,
                headers=_headers(cfg),
            )
            resp.raise_for_status()
            data = resp.json()
            choices = data.get("choices") or []
            if not choices:
                raise ModelUnavailableError("Remote model returned no choices")
            msg = choices[0].get("message") or {}
            text = msg.get("content") or choices[0].get("text") or ""
            if not text:
                raise ModelUnavailableError("Remote model returned empty content")
            return text


model_client = RemoteModelClient()
