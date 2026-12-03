"""Deterministic spatial analysis for ARCHITECTURAL sheets (rooms and apertures)."""

from .aperture_detector import (
    Aperture,
    ApertureDetectorConfig,
    ApertureType,
    LineSegment,
    detect_apertures,
)
from .room_classifier import (
    Room,
    RoomClassifierConfig,
    RoomType,
    classify_label,
    classify_rooms,
    shoelace_area,
)

__all__ = [
    "Aperture",
    "ApertureDetectorConfig",
    "ApertureType",
    "LineSegment",
    "Room",
    "RoomClassifierConfig",
    "RoomType",
    "classify_label",
    "classify_rooms",
    "detect_apertures",
    "shoelace_area",
]
