"""Room-based WebSocket hub. Room name: bim_{project_id}.

If SiteFlow already has a hub, implement `publish(room, event)` on an adapter around it
and pass that as `hub` to install(); the REST routes only depend on `publish`.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from typing import Protocol

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

log = logging.getLogger("bim_collab.ws")


def room_name(project_id: str) -> str:
    return f"bim_{project_id}"


class Broadcaster(Protocol):
    async def publish(self, room: str, event: dict) -> None: ...


class BimRoomHub:
    def __init__(self) -> None:
        self._rooms: dict[str, set[WebSocket]] = defaultdict(set)

    async def join(self, room: str, ws: WebSocket) -> None:
        await ws.accept()
        self._rooms[room].add(ws)

    def leave(self, room: str, ws: WebSocket) -> None:
        self._rooms[room].discard(ws)
        if not self._rooms[room]:
            self._rooms.pop(room, None)

    async def publish(self, room: str, event: dict) -> None:
        sockets = list(self._rooms.get(room, ()))
        if not sockets:
            return
        payload = json.dumps(event)

        async def _send(ws: WebSocket) -> None:
            try:
                await asyncio.wait_for(ws.send_text(payload), timeout=2)
            except Exception:  # dead/slow client: drop it, others unaffected
                self.leave(room, ws)

        await asyncio.gather(*(_send(ws) for ws in sockets))  # parallel => low fan-out latency


def build_ws_router(hub: BimRoomHub) -> APIRouter:
    router = APIRouter()

    @router.websocket("/ws/bim/{project_id}")
    async def bim_room(ws: WebSocket, project_id: str):
        # TODO: validate SiteFlow session/token + project membership before join().
        room = room_name(project_id)
        await hub.join(room, ws)
        try:
            while True:
                if (await ws.receive_text()) == "ping":
                    await ws.send_text("pong")
        except WebSocketDisconnect:
            pass
        finally:
            hub.leave(room, ws)

    return router
