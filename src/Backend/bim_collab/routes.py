from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Response

from .schemas import MarkupIn, MarkupOut
from .store import MarkupStore
from .ws import Broadcaster, room_name


def default_get_user(x_user_name: str | None = Header(None, alias="X-User-Name")) -> str:
    """Dev stand-in. Replace with SiteFlow's auth dependency (author is never client-supplied)."""
    if not x_user_name:
        raise HTTPException(401, "Authentication required")
    return x_user_name


def build_markup_router(store: MarkupStore, hub: Broadcaster, notifier, get_user=default_get_user) -> APIRouter:
    router = APIRouter(prefix="/api/bim/markup", tags=["bim-markup"])

    @router.post("", response_model=MarkupOut, status_code=201)
    async def create_markup(body: MarkupIn, response: Response, bg: BackgroundTasks,
                            user: str = Depends(get_user)):
        data = body.model_dump()
        data["id"] = data["id"] or uuid.uuid4().hex
        data["author"] = user
        data["timestamp"] = (body.timestamp or datetime.now(timezone.utc)).isoformat()
        row, created = store.insert_if_absent(data)
        if not created:                       # offline replay of an already-saved markup
            response.status_code = 200
            return row
        await hub.publish(room_name(row["project_id"]), {"event": "markup_added", "markup": row})
        bg.add_task(notifier.markup_added, row)
        return row

    @router.get("", response_model=list[MarkupOut])
    def list_markup(view_id: str = Query(..., min_length=1), user: str = Depends(get_user)):
        return store.list_for_view(view_id)   # includes resolved; clients hide them by default

    @router.patch("/{markup_id}/resolve", response_model=MarkupOut)
    async def resolve_markup(markup_id: str, user: str = Depends(get_user)):
        row, changed = store.resolve(markup_id, user)
        if row is None:
            raise HTTPException(404, "Markup not found")
        if changed:
            await hub.publish(room_name(row["project_id"]), {"event": "markup_resolved", "markup": row})
        return row

    @router.delete("/{markup_id}", status_code=204)
    async def delete_markup(markup_id: str, user: str = Depends(get_user)):
        row = store.delete(markup_id)
        if row is None:
            raise HTTPException(404, "Markup not found")
        await hub.publish(room_name(row["project_id"]),
                          {"event": "markup_deleted", "id": row["id"], "view_id": row["view_id"]})
        return Response(status_code=204)

    return router
