"""Full seven-layer schema: sources, proposals, canonical model, analysis, design, QS.

Revision ID: 0001
Revises:
Create Date: 2026-11-30

FK ordering: projects -> storeys/grids/materials -> sections -> source documents -> raw entities
-> canonical objects -> structural proposals (proposals.canonical_object_id references canonical
objects, so canonical objects are created first; there is no true FK cycle, hence no use_alter) ->
analysis runs -> analysis results -> design records -> QS takeoffs.

PostgreSQL only: GIN indexes on every JSONB column. On SQLite the JSON columns are plain JSON and
the GIN indexes are skipped by dialect, the rest of the migration is identical.
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

JSONType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
TS = sa.DateTime(timezone=True)

PROPOSAL_STATUSES = ("pending", "accepted", "rejected", "needs_review", "manual_required", "insufficient")
CANONICAL_OBJECT_TYPES = ("column", "beam", "slab", "wall", "foundation", "grid")

GIN_INDEXED_COLUMNS: tuple[tuple[str, str], ...] = (
    ("fundi_materials", "properties"), ("fundi_materials", "properties_units"), ("fundi_sections", "dimensions"),
    ("fundi_source_documents", "ingest_summary"),
    ("fundi_raw_entities", "geometry"), ("fundi_raw_entities", "properties"),
    ("fundi_structural_proposals", "evidence"), ("fundi_structural_proposals", "source_entity_ids"),
    ("fundi_structural_proposals", "geometry"),
    ("fundi_canonical_objects", "geometry"), ("fundi_canonical_objects", "source_proposal_ids"),
    ("fundi_canonical_objects", "source_doc_ids"),
    ("fundi_analysis_runs", "load_combination_ids"),
    ("fundi_analysis_results", "result_data"), ("fundi_analysis_results", "units"),
    ("fundi_design_records", "input_data"), ("fundi_design_records", "result_data"), ("fundi_design_records", "units"),
    ("fundi_qs_takeoffs", "source_geometry"),
)


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _pk() -> sa.Column:
    return sa.Column("id", sa.Uuid(), primary_key=True)


def upgrade() -> None:
    op.create_table(
        "fundi_projects", _pk(),
        sa.Column("name", sa.Text(), nullable=False), sa.Column("description", sa.Text()),
        sa.Column("design_standard", sa.Text()),
        sa.Column("default_units", sa.Text(), server_default="metric"),
        sa.Column("created_at", TS),
    )
    op.create_index("ix_fundi_projects_created_at", "fundi_projects", ["created_at"])

    op.create_table(
        "fundi_storeys", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("level_metres", sa.Float(), nullable=False),
        sa.Column("height_metres", sa.Float()),
        sa.Column("ordinal", sa.Integer(), nullable=False),
    )
    op.create_index("ix_fundi_storeys_project_id", "fundi_storeys", ["project_id"])

    op.create_table(
        "fundi_grids", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("direction", sa.Text(), nullable=False),
        sa.Column("position_metres", sa.Float(), nullable=False),
        sa.CheckConstraint("direction IN ('X', 'Y')", name="ck_fundi_grids_direction"),
    )
    op.create_index("ix_fundi_grids_project_id", "fundi_grids", ["project_id"])

    op.create_table(
        "fundi_materials", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False), sa.Column("material_type", sa.Text(), nullable=False),
        sa.Column("grade", sa.Text()), sa.Column("properties", JSONType), sa.Column("properties_units", JSONType),
    )
    op.create_index("ix_fundi_materials_project_id", "fundi_materials", ["project_id"])

    op.create_table(
        "fundi_sections", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("name", sa.Text(), nullable=False), sa.Column("section_type", sa.Text(), nullable=False),
        sa.Column("dimensions", JSONType, nullable=False),
        sa.Column("dimension_units", sa.Text(), nullable=False, server_default="mm"),
        sa.Column("material_id", sa.Uuid(), sa.ForeignKey("fundi_materials.id")),
    )
    op.create_index("ix_fundi_sections_project_id", "fundi_sections", ["project_id"])

    op.create_table(
        "fundi_source_documents", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id")),
        sa.Column("filename", sa.Text(), nullable=False), sa.Column("original_format", sa.Text(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False), sa.Column("file_size_bytes", sa.BigInteger()),
        sa.Column("storage_path", sa.Text(), nullable=False),
        sa.Column("uploaded_at", TS, nullable=False), sa.Column("uploaded_by", sa.Text()),
        sa.Column("ingest_summary", JSONType),
        sa.UniqueConstraint("sha256", name="uq_fundi_source_documents_sha256"),
    )
    op.create_index("ix_fundi_source_documents_project_id", "fundi_source_documents", ["project_id"])
    op.create_index("ix_fundi_source_documents_uploaded_at", "fundi_source_documents", ["uploaded_at"])

    op.create_table(
        "fundi_raw_entities", _pk(),
        sa.Column("source_doc_id", sa.Uuid(), sa.ForeignKey("fundi_source_documents.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sheet_name", sa.Text()), sa.Column("entity_handle", sa.Text()),
        sa.Column("entity_type", sa.Text(), nullable=False), sa.Column("layer_name", sa.Text()),
        sa.Column("geometry", JSONType, nullable=False), sa.Column("properties", JSONType),
        sa.UniqueConstraint("source_doc_id", "entity_handle", name="uq_fundi_raw_entities_doc_handle"),
    )
    op.create_index("ix_fundi_raw_entities_source_doc_id", "fundi_raw_entities", ["source_doc_id"])

    op.create_table(
        "fundi_canonical_objects", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("object_type", sa.Text(), nullable=False),
        sa.Column("storey_id", sa.Uuid(), sa.ForeignKey("fundi_storeys.id")),
        sa.Column("grid_ref", sa.Text()), sa.Column("geometry", JSONType, nullable=False),
        sa.Column("material_id", sa.Uuid(), sa.ForeignKey("fundi_materials.id")),
        sa.Column("section_id", sa.Uuid(), sa.ForeignKey("fundi_sections.id")),
        sa.Column("source_proposal_ids", JSONType), sa.Column("source_doc_ids", JSONType),
        sa.Column("ifc_global_id", sa.Text()),
        sa.Column("created_at", TS, nullable=False), sa.Column("created_by", sa.Text()),
        sa.Column("modified_at", TS),
        sa.CheckConstraint(_in_list("object_type", CANONICAL_OBJECT_TYPES), name="ck_fundi_canonical_objects_object_type"),
    )
    op.create_index("ix_fundi_canonical_objects_project_id", "fundi_canonical_objects", ["project_id"])
    op.create_index("ix_fundi_canonical_objects_created_at", "fundi_canonical_objects", ["created_at"])
    op.create_index("ix_fundi_canonical_objects_storey_id", "fundi_canonical_objects", ["storey_id"])

    op.create_table(
        "fundi_structural_proposals", _pk(),
        sa.Column("source_doc_id", sa.Uuid(), sa.ForeignKey("fundi_source_documents.id"), nullable=False),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id")),
        sa.Column("proposal_type", sa.Text(), nullable=False), sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("evidence", JSONType, nullable=False), sa.Column("source_entity_ids", JSONType),
        sa.Column("geometry", JSONType, nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("engineer_note", sa.Text()),
        sa.Column("created_at", TS, nullable=False), sa.Column("reviewed_at", TS), sa.Column("reviewed_by", sa.Text()),
        sa.Column("canonical_object_id", sa.Uuid(), sa.ForeignKey("fundi_canonical_objects.id", ondelete="SET NULL")),
        sa.Column("deleted_at", TS),
        sa.CheckConstraint(_in_list("status", PROPOSAL_STATUSES), name="ck_fundi_structural_proposals_status"),
    )
    op.create_index("ix_fundi_structural_proposals_project_id", "fundi_structural_proposals", ["project_id"])
    op.create_index("ix_fundi_structural_proposals_created_at", "fundi_structural_proposals", ["created_at"])
    op.create_index("ix_fundi_structural_proposals_source_doc_id", "fundi_structural_proposals", ["source_doc_id"])
    op.create_index("ix_fundi_structural_proposals_status", "fundi_structural_proposals", ["status"])

    op.create_table(
        "fundi_analysis_runs", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("model_snapshot_hash", sa.Text()), sa.Column("solver", sa.Text(), nullable=False),
        sa.Column("analysis_type", sa.Text()), sa.Column("load_combination_ids", JSONType),
        sa.Column("status", sa.Text()), sa.Column("created_at", TS), sa.Column("completed_at", TS),
        sa.Column("error_message", sa.Text()),
    )
    op.create_index("ix_fundi_analysis_runs_project_id", "fundi_analysis_runs", ["project_id"])
    op.create_index("ix_fundi_analysis_runs_created_at", "fundi_analysis_runs", ["created_at"])

    op.create_table(
        "fundi_analysis_results", _pk(),
        sa.Column("run_id", sa.Uuid(), sa.ForeignKey("fundi_analysis_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("canonical_object_id", sa.Uuid(), sa.ForeignKey("fundi_canonical_objects.id")),
        sa.Column("result_type", sa.Text()), sa.Column("result_data", JSONType, nullable=False),
        sa.Column("units", JSONType, nullable=False),
    )
    op.create_index("ix_fundi_analysis_results_run_id", "fundi_analysis_results", ["run_id"])
    op.create_index("ix_fundi_analysis_results_canonical_object_id", "fundi_analysis_results", ["canonical_object_id"])

    op.create_table(
        "fundi_design_records", _pk(),
        sa.Column("analysis_run_id", sa.Uuid(), sa.ForeignKey("fundi_analysis_runs.id")),
        sa.Column("canonical_object_id", sa.Uuid(), sa.ForeignKey("fundi_canonical_objects.id")),
        sa.Column("design_engine", sa.Text(), nullable=False), sa.Column("design_standard", sa.Text(), nullable=False),
        sa.Column("input_data", JSONType, nullable=False), sa.Column("result_data", JSONType, nullable=False),
        sa.Column("units", JSONType), sa.Column("utilisation", sa.Float()), sa.Column("status", sa.Text()),
        sa.Column("created_at", TS),
    )
    op.create_index("ix_fundi_design_records_created_at", "fundi_design_records", ["created_at"])
    op.create_index("ix_fundi_design_records_canonical_object_id", "fundi_design_records", ["canonical_object_id"])
    op.create_index("ix_fundi_design_records_analysis_run_id", "fundi_design_records", ["analysis_run_id"])

    op.create_table(
        "fundi_qs_takeoffs", _pk(),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("fundi_projects.id"), nullable=False),
        sa.Column("canonical_object_id", sa.Uuid(), sa.ForeignKey("fundi_canonical_objects.id")),
        sa.Column("source_proposal_id", sa.Uuid(), sa.ForeignKey("fundi_structural_proposals.id")),
        sa.Column("item_description", sa.Text(), nullable=False), sa.Column("quantity", sa.Float(), nullable=False),
        sa.Column("unit", sa.Text(), nullable=False), sa.Column("measurement_basis", sa.Text()),
        sa.Column("source_geometry", JSONType), sa.Column("measurement_rule", sa.Text()),
        sa.Column("created_at", TS),
    )
    op.create_index("ix_fundi_qs_takeoffs_project_id", "fundi_qs_takeoffs", ["project_id"])
    op.create_index("ix_fundi_qs_takeoffs_created_at", "fundi_qs_takeoffs", ["created_at"])

    if op.get_bind().dialect.name == "postgresql":
        for table, column in GIN_INDEXED_COLUMNS:
            op.create_index(f"gin_{table}_{column}", table, [column], postgresql_using="gin")


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        for table, column in reversed(GIN_INDEXED_COLUMNS):
            op.drop_index(f"gin_{table}_{column}", table_name=table)
    for table in (
        "fundi_qs_takeoffs", "fundi_design_records", "fundi_analysis_results", "fundi_analysis_runs",
        "fundi_structural_proposals", "fundi_canonical_objects", "fundi_raw_entities", "fundi_source_documents",
        "fundi_sections", "fundi_materials", "fundi_grids", "fundi_storeys", "fundi_projects",
    ):
        op.drop_table(table)
