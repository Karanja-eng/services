"""Boundary to the canonical model. Implement DetailRepository against your storage."""
import threading
import uuid
from typing import Protocol

from .models import BoundingBox, Entity


class DetailRepository(Protocol):
    def get_view_entities(self, project_id: str, view_id: str) -> list[Entity] | None:
        """2D entities in the view's own plane (model mm), or None if not found."""

    def save_detail(self, project_id: str, source_view_id: str,
                    region: BoundingBox, scale: int) -> tuple[str, int]:
        """Persist and return (detail_id, number). The number must be allocated atomically."""

    def detail_exists(self, detail_id: str) -> bool: ...


class InMemoryDetailRepository:
    """For tests and local development only."""

    def __init__(self, views: dict[tuple[str, str], list[Entity]] | None = None):
        self.views = views or {}
        self.details: dict[str, dict] = {}
        self._lock = threading.Lock()

    def get_view_entities(self, project_id, view_id):
        return self.views.get((project_id, view_id))

    def save_detail(self, project_id, source_view_id, region, scale):
        with self._lock:
            number = 1 + sum(d["project_id"] == project_id for d in self.details.values())
            detail_id = f"detail-{uuid.uuid4().hex}"
            self.details[detail_id] = {
                "project_id": project_id, "source_view_id": source_view_id,
                "region": region, "scale": scale, "number": number,
            }
        return detail_id, number

    def detail_exists(self, detail_id):
        return detail_id in self.details
