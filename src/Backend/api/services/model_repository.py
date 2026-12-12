"""Model loading. Override get_model_repository to read from the project database."""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Protocol

from api.schemas.model_check import PROJECT_ID_PATTERN, BIMModel


class ModelRepository(Protocol):
    def get(self, project_id: str) -> BIMModel | None: ...


class JsonModelRepository:
    """Reads <root>/<project_id>.json."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def get(self, project_id: str) -> BIMModel | None:
        if not re.fullmatch(PROJECT_ID_PATTERN, project_id):
            return None
        path = self.root / f"{project_id}.json"
        if not path.is_file():
            return None
        return BIMModel.model_validate_json(path.read_text(encoding="utf-8"))


def get_model_repository() -> ModelRepository:
    return JsonModelRepository(Path(os.environ.get("FUNDI_BIM_MODEL_DIR", "data/bim_models")))
