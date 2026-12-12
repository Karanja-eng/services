"""bim_views: auto-generated BIM view registry

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-08
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001_initial_project_tables"
branch_labels = None
depends_on = None

VIEW_TYPES = ("storey", "section", "elevation", "detail", "model")


def upgrade() -> None:
    op.create_table(
        "bim_views",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), nullable=False),
        sa.Column("view_type", sa.String(16), nullable=False),
        sa.Column("label", sa.String(255), nullable=False),
        sa.Column("storey_id", sa.String(64), nullable=True),
        sa.Column(
            "metadata_json",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "view_type IN ({})".format(", ".join(f"'{t}'" for t in VIEW_TYPES)),
            name="ck_bim_views_view_type",
        ),
    )
    op.create_index("ix_bim_views_project_type", "bim_views", ["project_id", "view_type"])
    op.create_index("ix_bim_views_project_storey", "bim_views", ["project_id", "storey_id"])


def downgrade() -> None:
    op.drop_index("ix_bim_views_project_storey", table_name="bim_views")
    op.drop_index("ix_bim_views_project_type", table_name="bim_views")
    op.drop_table("bim_views")
