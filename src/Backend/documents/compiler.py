"""ReportLab PDF compiler for BIM Document Compiler."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A1, A2, A3, A4, landscape, portrait
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .models import BlockType, ContentBlock, Document

_PAGE_SIZES = {"A1": A1, "A2": A2, "A3": A3, "A4": A4}


class DocumentCompiler:
    """Compiles a Document of ContentBlocks into a print-ready PDF."""

    def _pagesize(self, doc: Document):
        base = _PAGE_SIZES.get(doc.page_size, A4)
        return landscape(base) if doc.orientation == "landscape" else portrait(base)

    def _render_block(self, block: ContentBlock, styles: Any) -> list[Any]:
        c = block.content or {}
        bt = block.block_type
        flowables: list[Any] = []

        if bt == BlockType.PAGE_BREAK:
            flowables.append(PageBreak())
        elif bt == BlockType.SPACER:
            h_mm = float(c.get("height_mm", block.position.height or 10.0))
            flowables.append(Spacer(1, max(2.0, h_mm) * mm))
        elif bt == BlockType.HEADING:
            level = int(c.get("level", 1))
            style_name = "Title" if level == 1 else "Heading2"
            flowables.append(Paragraph(str(c.get("text", "Heading")), styles[style_name]))
        elif bt == BlockType.PARAGRAPH:
            flowables.append(Paragraph(str(c.get("text", "")), styles["Normal"]))
        elif bt == BlockType.NOTE:
            tbl = Table([[Paragraph(f"<b>NOTE:</b> {c.get('text', '')}", styles["Normal"])]], colWidths=[170 * mm])
            tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f3f4f6")),
                ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#9ca3af")),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]))
            flowables.append(tbl)
        elif bt == BlockType.NUMBERED_LIST:
            for idx, item in enumerate(c.get("items", []), start=1):
                flowables.append(Paragraph(f"{idx}. {item}", styles["Normal"]))
        elif bt == BlockType.BULLET_LIST:
            for item in c.get("items", []):
                flowables.append(Paragraph(f"• {item}", styles["Normal"]))
        elif bt == BlockType.TABLE:
            rows = c.get("rows") or [["Column 1", "Column 2"], ["", ""]]
            tbl = Table(rows)
            tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey)]))
            flowables.append(tbl)
        elif bt == BlockType.TITLE_BLOCK:
            # Kenya NCA 180mm x 55mm title block format
            rows = [
                ["FUNDI STUDIO", f"Project: {c.get('project_name', '')}", f"No: {c.get('project_no', '')}"],
                [f"Client: {c.get('client', '')}", f"Scale: {c.get('scale', '1:100')}", f"Date: {c.get('date', '')}"],
                [f"Drawn: {c.get('drawn_by', '')}", f"Checked: {c.get('checked_by', '')}", f"Dwg: {c.get('drawing_no', 'A-01')} Rev {c.get('revision', 'R0')}"],
            ]
            tbl = Table(rows, colWidths=[60 * mm, 60 * mm, 60 * mm])
            tbl.setStyle(TableStyle([
                ("GRID", (0, 0), (-1, -1), 0.75, colors.black),
                ("BOX", (0, 0), (-1, -1), 1.5, colors.black),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
            ]))
            flowables.append(tbl)
        elif bt == BlockType.BOQ_TABLE:
            items = c.get("items", [])
            currency = c.get("currency", "KES")
            rows = [["Ref", "Description", "Unit", "Qty", f"Rate ({currency})", f"Amount ({currency})"]]
            for it in items:
                rows.append([
                    str(it.get("nrm2_code", "")),
                    str(it.get("description", ""))[:50],
                    str(it.get("unit", "")),
                    str(it.get("quantity", 0)),
                    str(it.get("rate_kes", "-")),
                    str(it.get("amount_kes", "-")),
                ])
            tbl = Table(rows)
            tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f2937")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
            ]))
            flowables.append(tbl)
        elif bt == BlockType.BBS_TABLE:
            bbs = c.get("bbs") or {}
            bars = bbs.get("bars", [])
            rows = [["Mark", "Bar", "Shape", "No.", "Len (mm)", "Mass (kg)"]]
            for b in bars:
                rows.append([
                    str(b.get("mark", "")),
                    str(b.get("bar_ref", "")),
                    str(b.get("shape_code", "")),
                    str(b.get("no_of_bars", "")),
                    str(b.get("length_mm", "")),
                    str(b.get("mass_kg", "")),
                ])
            tbl = Table(rows)
            tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("FONTSIZE", (0, 0), (-1, -1), 8)]))
            flowables.append(tbl)
        elif bt == BlockType.DRAWING_PANEL:
            label = f"Drawing Panel: {c.get('drawing_type', 'plan')} ({c.get('source', '')}: {c.get('source_ref', '')})"
            flowables.append(Paragraph(label, styles["Normal"]))
        elif bt == BlockType.SIGNATURE_BLOCK:
            sig = Table([["Signature: ______________________", f"Name: {c.get('name', '')}", f"Date: {c.get('date', '')}"]])
            flowables.append(sig)
        flowables.append(Spacer(1, 4 * mm))
        return flowables

    def compile(self, doc: Document, output_path: str) -> str:
        out = Path(output_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        pdf = SimpleDocTemplate(
            str(out),
            pagesize=self._pagesize(doc),
            leftMargin=10 * mm,
            rightMargin=10 * mm,
            topMargin=10 * mm,
            bottomMargin=10 * mm,
        )
        styles = getSampleStyleSheet()
        sorted_blocks = sorted(doc.blocks, key=lambda b: (b.page, b.z_index))
        story: list[Any] = []
        current_page = 1
        for block in sorted_blocks:
            while current_page < block.page:
                story.append(PageBreak())
                current_page += 1
            story.extend(self._render_block(block, styles))
        if not story:
            story.append(Paragraph(doc.title, styles["Title"]))
        pdf.build(story)
        return str(out)
