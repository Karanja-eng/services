"""Project-centric canonical model, drawing, design, and QS persistence models."""
from datetime import datetime
import uuid
from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from Databases.config import Base
from Databases.types import PortableJSON


def _new_id() -> str:
    return str(uuid.uuid4())


class Project(Base):
    """Top-level engineering project owning models, drawings, designs, and takeoffs."""
    __tablename__ = "fundi_projects"

    id = Column(String(64), primary_key=True, default=_new_id)
    name = Column(String(200), nullable=False)
    description = Column(Text, default="")
    length_unit = Column(String(16), default="m", nullable=False)
    coordinate_system = Column(String(64), default="Z-up right-handed", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    revisions = relationship(
        "EngineeringModelRevision",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="EngineeringModelRevision.revision_index.desc()",
    )
    takeoffs = relationship(
        "QsTakeoffRecord",
        back_populates="project",
        cascade="all, delete-orphan",
    )
    designs = relationship(
        "DesignCalculationRecord",
        back_populates="project",
        cascade="all, delete-orphan",
    )


class EngineeringModelRevision(Base):
    """Versioned canonical engineering model snapshot linked to DXF/IFC artefacts."""
    __tablename__ = "fundi_model_revisions"

    id = Column(String(64), primary_key=True, default=_new_id)
    project_id = Column(String(64), ForeignKey("fundi_projects.id"), nullable=False, index=True)
    model_id = Column(String(128), nullable=False, index=True)
    schema_id = Column(String(64), default="fundi.canonical/1", nullable=False)
    revision_index = Column(Integer, default=1, nullable=False)
    fingerprint = Column(String(64), default="")
    document_json = Column(PortableJSON, nullable=False)
    dxf_url = Column(String(512), default="")
    ifc_url = Column(String(512), default="")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    project = relationship("Project", back_populates="revisions")


class QsTakeoffRecord(Base):
    """Persisted quantity surveying takeoff & BOQ linked to a project/model."""
    __tablename__ = "fundi_qs_takeoffs"

    id = Column(String(64), primary_key=True, default=_new_id)
    project_id = Column(String(64), ForeignKey("fundi_projects.id"), nullable=False, index=True)
    model_revision_id = Column(String(64), ForeignKey("fundi_model_revisions.id"), nullable=True)
    category = Column(String(64), nullable=False)
    items_json = Column(PortableJSON, nullable=False)
    summary_json = Column(PortableJSON, default=dict)
    total_cost = Column(Float, default=0.0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    project = relationship("Project", back_populates="takeoffs")


class DesignCalculationRecord(Base):
    """Persisted structural design calculation linked to a project/model."""
    __tablename__ = "fundi_design_records"

    id = Column(String(64), primary_key=True, default=_new_id)
    project_id = Column(String(64), ForeignKey("fundi_projects.id"), nullable=False, index=True)
    model_revision_id = Column(String(64), ForeignKey("fundi_model_revisions.id"), nullable=True)
    discipline = Column(String(64), nullable=False)
    element_type = Column(String(64), nullable=False)
    inputs_json = Column(PortableJSON, nullable=False)
    results_json = Column(PortableJSON, nullable=False)
    status = Column(String(32), default="ok")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    project = relationship("Project", back_populates="designs")
