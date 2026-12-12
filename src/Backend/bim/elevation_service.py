"""Load model -> generate -> persist. Shared by the route and the import pipeline."""
from __future__ import annotations

from typing import Protocol

from .elevation import direction_name, generate_elevation

DEFAULT_DIRECTIONS = (0, 90, 180, 270)


class BimRepository(Protocol):
    def load_entities(self, project_id: str) -> list[dict]: ...
    def upsert_view(self, project_id: str, view_id: str, view_type: str,
                    name: str, data: dict) -> None:
        """Insert or replace the bim_views row keyed on (project_id, view_id)."""


def build_view(repo: BimRepository, project_id: str, elevation_id: str,
               direction_deg: float, entities: list[dict] | None = None) -> dict:
    if entities is None:
        entities = repo.load_entities(project_id)
    if not entities:
        raise LookupError(f"no model entities for project {project_id}")
    result = generate_elevation(entities, direction_deg)
    name = direction_name(direction_deg)
    title = f"{name} ELEVATION" if name.isalpha() else f"ELEVATION {direction_deg % 360:g}°"
    repo.upsert_view(project_id, elevation_id, "elevation", title,
                     {"direction_deg": direction_deg, **result})
    return result


def generate_default_elevations(repo: BimRepository, project_id: str) -> dict[str, str]:
    """Call this at the end of the BIM-ENG-03 import.

    Returns {elevation_id: error} for views that failed; empty means all four
    were stored. A bad elevation does not abort the import.
    """
    errors: dict[str, str] = {}
    entities = repo.load_entities(project_id)
    for deg in DEFAULT_DIRECTIONS:
        view_id = f"elevation-{direction_name(deg).lower()}"
        try:
            build_view(repo, project_id, view_id, deg, entities)
        except (LookupError, ValueError) as exc:
            errors[view_id] = str(exc)
    return errors
