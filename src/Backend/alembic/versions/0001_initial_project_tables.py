"""Initial Fundi Studio project, model revision, QS takeoff, and design tables.

Revision ID: 0001_initial_project_tables
Revises:
Create Date: 2026-11-26
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0001_initial_project_tables"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "fundi_projects",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("length_unit", sa.String(16), nullable=False, server_default="m"),
        sa.Column("coordinate_system", sa.String(64), nullable=False, server_default="Z-up right-handed"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "fundi_model_revisions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("project_id", sa.String(64), sa.ForeignKey("fundi_projects.id"), nullable=False, index=True),
        sa.Column("model_id", sa.String(128), nullable=False, index=True),
        sa.Column("schema_id", sa.String(64), nullable=False, server_default="fundi.canonical/1"),
        sa.Column("revision_index", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("fingerprint", sa.String(64), nullable=True),
        sa.Column("document_json", sa.JSON(), nullable=False),
        sa.Column("dxf_url", sa.String(512), nullable=True),
        sa.Column("ifc_url", sa.String(512), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "fundi_qs_takeoffs",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("project_id", sa.String(64), sa.ForeignKey("fundi_projects.id"), nullable=False, index=True),
        sa.Column("model_revision_id", sa.String(64), sa.ForeignKey("fundi_model_revisions.id"), nullable=True),
        sa.Column("category", sa.String(64), nullable=False),
        sa.Column("items_json", sa.JSON(), nullable=False),
        sa.Column("summary_json", sa.JSON(), nullable=True),
        sa.Column("total_cost", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "fundi_design_records",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("project_id", sa.String(64), sa.ForeignKey("fundi_projects.id"), nullable=False, index=True),
        sa.Column("model_revision_id", sa.String(64), sa.ForeignKey("fundi_model_revisions.id"), nullable=True),
        sa.Column("discipline", sa.String(64), nullable=False),
        sa.Column("element_type", sa.String(64), nullable=False),
        sa.Column("inputs_json", sa.JSON(), nullable=False),
        sa.Column("results_json", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(32), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("fundi_design_records")
    op.drop_table("fundi_qs_takeoffs")
    op.drop_table("fundi_model_revisions")
    op.drop_table("fundi_projects")
