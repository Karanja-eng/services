"""Spatial interpretation, rooms, and apertures."""

from .aperture_detector import Aperture, ApertureType, detect_apertures
from .room_classifier import Room, RoomType, classify_rooms
from .spatial import interpret_sheet

__all__ = [
    "Aperture",
    "ApertureType",
    "Room",
    "RoomType",
    "classify_rooms",
    "detect_apertures",
    "interpret_sheet",
]
