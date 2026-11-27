"""FundiStudio configuration — read from environment."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).parent.parent.parent

# Database
DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    f"sqlite:///{BASE_DIR}/data/fundi.db",
)

# Template bundle directory
# Point this at a bundle folder (or unzipped bundle) containing templates.jsonl,
# archetypes.jsonl, bundle_manifest.json, and files/{dxf,preview,thumb}/.
# Example: export TEMPLATE_BUNDLE_DIR=/data/bundles/bundle_abc12345
TEMPLATE_BUNDLE_DIR = os.environ.get(
    "TEMPLATE_BUNDLE_DIR",
    str(BASE_DIR / "tests" / "fixtures" / "template_bundle"),
)

# Local copy of files extracted from bundle (served by streaming endpoint)
TEMPLATE_FILES_DIR = os.environ.get(
    "TEMPLATE_FILES_DIR",
    str(BASE_DIR / "data" / "template_files"),
)

# App
DEBUG = os.environ.get("DEBUG", "1") == "1"
API_PREFIX = "/api"
