"""BIM collaboration layer: markup REST routes + bim_{project_id} WebSocket room."""
from .notify import Member, MarkupNotifier
from .routes import build_markup_router, default_get_user
from .store import MarkupStore
from .ws import BimRoomHub, build_ws_router, room_name


def install(app, *, store=None, hub=None, notifier=None,
            get_user=default_get_user, db_path="bim_markup.db"):
    """Wire into the FastAPI app. Pass SiteFlow's auth dependency as `get_user`
    and a SiteFlow-backed `hub` / `notifier` to reuse its WebSocket and push."""
    store = store or MarkupStore(db_path)
    hub = hub or BimRoomHub()
    notifier = notifier or MarkupNotifier()
    app.include_router(build_markup_router(store, hub, notifier, get_user))
    app.include_router(build_ws_router(hub))
    return store, hub, notifier
