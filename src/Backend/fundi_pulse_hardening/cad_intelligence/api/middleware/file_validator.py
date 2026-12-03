"""Content-level validation of DXF/DWG uploads, plus a request body size cap."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

from fastapi import HTTPException, Request, UploadFile
from starlette.datastructures import UploadFile as StarletteUploadFile
from starlette.responses import JSONResponse

MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_FILENAME_LENGTH = 100
HEAD_BYTES = 1000
DWG_MAGIC = (b"AC1032", b"AC1027", b"AC1024")

# Optional UTF-8 BOM and leading 999 comment pairs, then group code 0 / SECTION.
_DXF_MAGIC = re.compile(
    rb"\A(?:\xef\xbb\xbf)?(?:[ \t]*999[ \t]*\r?\n[^\r\n]*\r?\n)*"
    rb"[ \t]*0[ \t]*\r?\nSECTION[ \t]*\r?\n"
)
_DXF_HEADER = re.compile(rb"\r?\n[ \t]*2[ \t]*\r?\nHEADER[ \t]*\r?\n")
_UNSAFE_SEQUENCES = ("../", "./", "..\\", ".\\", "\x00")


@dataclass(frozen=True)
class ValidationResult:
    valid: bool
    error: str | None
    file_type: str  # "dxf" | "dwg" | "unknown"
    status_code: int = 200


def _reject(error: str, status_code: int = 422, file_type: str = "unknown") -> ValidationResult:
    return ValidationResult(False, error, file_type, status_code)


def sanitize_filename(filename: str) -> str:
    name = os.path.basename((filename or "").replace("\\", "/").replace("\x00", ""))
    name = re.sub(r"[^A-Za-z0-9_.-]", "", name.replace(" ", "_")).lstrip(".")
    stem, ext = os.path.splitext(name)
    if name.lower() in ("dxf", "dwg"):  # the whole stem was stripped away
        stem, ext = "file", f".{name}"
    ext = ext[:10]
    stem = stem[: MAX_FILENAME_LENGTH - len(ext)] or "file"
    return f"{stem}{ext}"


def _file_size(file: UploadFile) -> int:
    handle = file.file
    handle.seek(0, os.SEEK_END)
    size = handle.tell()
    handle.seek(0)
    return size


def _decode(head: bytes) -> str:
    try:
        return head.decode("utf-8")
    except UnicodeDecodeError:
        return head.decode("latin-1")


async def validate_dxf_file(file: UploadFile) -> ValidationResult:
    """Validate a DXF or DWG upload. The file is rewound before returning."""
    raw_name = file.filename or ""
    if not raw_name or any(seq in raw_name for seq in _UNSAFE_SEQUENCES):
        return _reject("Unsafe or missing filename", 400)

    extension = os.path.splitext(sanitize_filename(raw_name))[1].lower()
    if extension not in (".dxf", ".dwg"):
        return _reject("Only .dxf and .dwg files are accepted", 415)

    if _file_size(file) > MAX_FILE_BYTES:
        return _reject("File exceeds the 50 MB limit", 413)

    await file.seek(0)
    head = await file.read(HEAD_BYTES)
    await file.seek(0)

    if head[:6] in DWG_MAGIC:
        if extension != ".dwg":
            return _reject("File content is DWG but extension is not .dwg", 415, "dwg")
        return ValidationResult(True, None, "dwg")

    if extension != ".dxf" or not _DXF_MAGIC.match(head):
        return _reject("File content is not a recognised DXF or DWG file", 415)
    if not _DXF_HEADER.search(head):
        return _reject("DXF HEADER section not found", 422, "dxf")
    if "\x00" in _decode(head):
        return _reject("DXF contains binary data", 422, "dxf")
    return ValidationResult(True, None, "dxf")


async def validate_upload_files(request: Request) -> None:
    """Router dependency: validate every uploaded file, whatever its field name.

    Sanitized names are written back onto the objects the endpoint receives.
    """
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        return
    form = await request.form()
    uploads = [v for _, v in form.multi_items() if isinstance(v, StarletteUploadFile)]
    request.state.file_count = len(uploads)
    for upload in uploads:
        result = await validate_dxf_file(upload)
        if not result.valid:
            raise HTTPException(status_code=result.status_code, detail=result.error)
        upload.filename = sanitize_filename(upload.filename or "")


class _BodyTooLarge(Exception):
    pass


class MaxBodySizeMiddleware:
    """Cap the whole request body while it streams in.

    FastAPI parses multipart bodies *before* dependencies run, so without this an
    unauthenticated client could fill the disk before receiving a 401.
    """

    def __init__(self, app, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        too_large = JSONResponse({"detail": "Request body too large"}, status_code=413)
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > self.max_bytes:
            await too_large(scope, receive, send)
            return

        received = 0
        exceeded = False
        started = False

        async def limited_receive():
            nonlocal received, exceeded
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    exceeded = True
                    raise _BodyTooLarge
            return message

        async def guarded_send(message):
            nonlocal started
            if exceeded and not started:
                return  # replace whatever the app made of the aborted read
            started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except Exception:
            if not exceeded:
                raise
        if exceeded and not started:
            await too_large(scope, receive, send)
