"""ORM models for the Template Library."""
from datetime import datetime
from sqlalchemy import (
    Column, String, Integer, Boolean, DateTime, Text, Float,
    ForeignKey, UniqueConstraint, Index,
)
from sqlalchemy.orm import relationship
from models.database import Base


class TemplateImport(Base):
    """One row per bundle import run."""
    __tablename__ = "template_imports"

    id = Column(Integer, primary_key=True, autoincrement=True)
    built_from_rev = Column(String(16), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    n_templates = Column(Integer, default=0)
    n_members = Column(Integer, default=0)
    n_archetypes = Column(Integer, default=0)
    n_dxf_files = Column(Integer, default=0)
    synthetic = Column(Boolean, default=False)
    manifest_raw = Column(Text)  # JSON of bundle_manifest.json
    template_id_map = Column(Text)  # JSON: {template_id -> [drawing_ids]}
    bundle_path = Column(String(512))

    templates = relationship("Template", back_populates="import_run")


class Template(Base):
    """
    One row per template FAMILY (grouped by template_id in the bundle).
    Stable key: canonical_drawing_id (drawing_id never changes).
    template_import_id links to the import run where this grouping was seen.
    """
    __tablename__ = "templates"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # Stable identifier — drawing_id of the canonical drawing
    canonical_drawing_id = Column(String(128), unique=True, nullable=False, index=True)
    # Per-bundle grouping id (may change between revisions)
    bundle_template_id = Column(String(128), nullable=False, index=True)

    title = Column(String(512), nullable=False)
    tier = Column(String(32), nullable=False)       # family|group|single
    category = Column(String(64), nullable=False)
    discipline = Column(String(64), nullable=False)
    view = Column(String(64), nullable=False)
    source_kind = Column(String(64), nullable=False)  # vector_dxf|raster_needs_prep
    cross_project = Column(Boolean, default=False)
    n_members = Column(Integer, default=1)
    n_tenders = Column(Integer, default=1)
    quality_confidence = Column(String(16), nullable=False)  # high|medium|low
    dxf_ok_share = Column(Float, default=0.0)
    has_scale_share = Column(Float, default=0.0)
    keywords = Column(Text)   # JSON array string
    synthetic = Column(Boolean, default=False, nullable=False, index=True)
    retired = Column(Boolean, default=False)  # set True if removed from later bundle

    # Full raw record from bundle — all fields preserved
    raw = Column(Text, nullable=False)

    import_run_id = Column(Integer, ForeignKey("template_imports.id"), nullable=True)
    import_run = relationship("TemplateImport", back_populates="templates")
    members = relationship("TemplateMember", back_populates="template",
                           foreign_keys="TemplateMember.canonical_drawing_id",
                           primaryjoin="Template.canonical_drawing_id == TemplateMember.canonical_drawing_id")

    __table_args__ = (
        Index("ix_templates_category_discipline", "category", "discipline"),
        Index("ix_templates_tier_confidence", "tier", "quality_confidence"),
    )


class TemplateMember(Base):
    """
    One row per drawing (canonical + variants).
    drawing_id is the permanent global key.
    """
    __tablename__ = "template_members"

    id = Column(Integer, primary_key=True, autoincrement=True)
    drawing_id = Column(String(128), unique=True, nullable=False, index=True)
    canonical_drawing_id = Column(String(128), ForeignKey("templates.canonical_drawing_id"),
                                  nullable=False, index=True)
    is_canonical = Column(Boolean, default=False)
    tender_id = Column(String(256))
    page = Column(Integer)
    sha = Column(String(64))
    dxf_path = Column(String(512))   # local file path after import
    preview_path = Column(String(512))
    thumb_path = Column(String(512))
    dxf_status = Column(String(16))  # OK|PARTIAL|null
    entity_count = Column(Integer)
    bbox_w = Column(Float)
    bbox_h = Column(Float)
    units_note = Column(String(128))
    scale_text = Column(String(64))
    similarity_to_canonical = Column(Float)
    is_addendum = Column(Boolean, default=False)
    dimension_texts = Column(Text)  # JSON array
    raw = Column(Text)              # full member JSON

    template = relationship("Template", back_populates="members",
                            foreign_keys=[canonical_drawing_id])


class Archetype(Base):
    """Project archetype — one row per archetype record in archetypes.jsonl."""
    __tablename__ = "archetypes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    archetype_id = Column(String(128), unique=True, nullable=False, index=True)
    category = Column(String(64))
    n_tenders = Column(Integer, default=0)
    n_families = Column(Integer, default=0)
    raw = Column(Text, nullable=False)
    import_run_id = Column(Integer, ForeignKey("template_imports.id"))


def run_migrations(engine_):
    """Create all tables (idempotent)."""
    Base.metadata.create_all(engine_)
