"""Cross-dialect SQLAlchemy column types (PostgreSQL + SQLite)."""
from sqlalchemy import JSON, String
from sqlalchemy.dialects.postgresql import JSONB, UUID

PortableJSON = JSON().with_variant(JSONB(), "postgresql")
PortableUUID = String(36).with_variant(UUID(as_uuid=True), "postgresql")
