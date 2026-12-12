"""PDF export: A4 landscape, title block on every page (project, client, QS, NCA registration)."""
from __future__ import annotations

import io

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import BaseDocTemplate, Frame, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

from .models import Boq

PURPLE = colors.HexColor("#6B46C1")
GRID = colors.HexColor("#CBD5E1")
TITLE_BLOCK_H = 24 * mm
PAGE = landscape(A4)
MARGIN = 10 * mm


def _money(x: float) -> str:
    return f"{x:,.2f}"


class _NumberedCanvas(rl_canvas.Canvas):
    """Two-pass canvas so each page can print 'Sheet n of N' in its title block."""

    def __init__(self, *args, boq: Boq, **kwargs):
        super().__init__(*args, **kwargs)
        self._boq = boq
        self._saved: list[dict] = []

    def showPage(self) -> None:
        self._saved.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total = len(self._saved)
        for state in self._saved:
            self.__dict__.update(state)
            self._title_block(total)
            super().showPage()
        super().save()

    def _title_block(self, total: int) -> None:
        boq = self._boq
        p = boq.project
        w, h = PAGE
        x0, x1 = MARGIN, w - MARGIN
        top = h - MARGIN
        bottom = top - TITLE_BLOCK_H
        self.setStrokeColor(PURPLE)
        self.setLineWidth(1.2)
        self.rect(x0, bottom, x1 - x0, TITLE_BLOCK_H)
        self.setFillColor(PURPLE)
        self.rect(x0, top - 7 * mm, x1 - x0, 7 * mm, stroke=0, fill=1)
        self.setFillColor(colors.white)
        self.setFont("Helvetica-Bold", 10)
        self.drawString(x0 + 3 * mm, top - 5 * mm, "BILL OF QUANTITIES — CSMM (KENYA)")
        self.setFont("Helvetica", 8)
        self.drawRightString(x1 - 3 * mm, top - 5 * mm, f"Sheet {self._pageNumber} of {total}")
        self.setFillColor(colors.black)
        cols = [
            ("Project", p.name),
            ("Client", p.client or "—"),
            ("Location", p.location or "—"),
            ("Quantity surveyor", p.qs_firm or "—"),
            ("NCA reg. no.", p.nca_reg_no or "—"),
            ("Date", f"{boq.generated_at:%d %b %Y}"),
        ]
        col_w = (x1 - x0) / len(cols)
        for i, (label, value) in enumerate(cols):
            cx = x0 + i * col_w + 3 * mm
            if i:
                self.setStrokeColor(GRID)
                self.setLineWidth(0.5)
                self.line(x0 + i * col_w, bottom + 6 * mm, x0 + i * col_w, top - 7 * mm)
            self.setFont("Helvetica", 6.5)
            self.setFillColor(colors.HexColor("#64748B"))
            self.drawString(cx, top - 11.5 * mm, label.upper())
            self.setFont("Helvetica-Bold", 8.5)
            self.setFillColor(colors.black)
            text = value if len(value) <= 34 else value[:33] + "…"
            self.drawString(cx, top - 16.5 * mm, text)
        self.setFont("Helvetica", 6.5)
        self.setFillColor(colors.HexColor("#64748B"))
        self.drawString(
            x0 + 3 * mm, bottom + 2 * mm,
            f"All amounts in KES. Rates: {boq.rate_table.market} {boq.rate_table.effective_year} v{boq.rate_table.version}, excl. VAT.",
        )


def _table(data: list[list], widths: list[float], numeric_cols: tuple[int, ...], total_rows: tuple[int, ...] = ()) -> Table:
    t = Table(data, colWidths=widths, repeatRows=1)
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), PURPLE),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.25, GRID),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F7FC")]),
    ]
    for c in numeric_cols:
        style.append(("ALIGN", (c, 0), (c, -1), "RIGHT"))
    for r in total_rows:
        style += [("FONTNAME", (0, r), (-1, r), "Helvetica-Bold"), ("LINEABOVE", (0, r), (-1, r), 0.8, colors.black),
                  ("BACKGROUND", (0, r), (-1, r), colors.HexColor("#EDE9FE"))]
    t.setStyle(TableStyle(style))
    return t


def build_pdf(boq: Boq) -> bytes:
    buf = io.BytesIO()
    doc = BaseDocTemplate(
        buf, pagesize=PAGE, leftMargin=MARGIN, rightMargin=MARGIN,
        topMargin=MARGIN + TITLE_BLOCK_H + 4 * mm, bottomMargin=MARGIN,
        title=f"Bill of Quantities — {boq.project.name}", author=boq.project.qs_firm or "Fundi Studio",
    )
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="body", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    doc.addPageTemplates([PageTemplate(id="boq", frames=[frame])])

    styles = getSampleStyleSheet()
    h = ParagraphStyle("h", parent=styles["Heading2"], textColor=PURPLE, spaceAfter=4)
    cell = ParagraphStyle("cell", parent=styles["BodyText"], fontSize=8, leading=9.5)
    note = ParagraphStyle("note", parent=styles["BodyText"], fontSize=8, textColor=colors.HexColor("#475569"))

    story: list = []
    populated = [s for s in boq.sections if s.items]

    story.append(Paragraph("Summary of sections", h))
    rows = [["Section", "Description", "Amount (KES)", "% of total"]]
    for s in populated:
        pct = (s.total_KES / boq.grand_total_KES * 100) if boq.grand_total_KES else 0
        rows.append([s.code, s.title, _money(s.total_KES), f"{pct:.1f}%"])
    rows.append(["", "GRAND TOTAL (KES)", _money(boq.grand_total_KES), "100.0%" if populated else ""])
    story.append(_table(rows, [25 * mm, 120 * mm, 45 * mm, 25 * mm], (2, 3), (len(rows) - 1,)))
    if boq.applied_storeys or boq.applied_sections:
        story += [Spacer(1, 4 * mm), Paragraph(
            "Filtered view: " + "; ".join(filter(None, [
                f"storeys {', '.join(boq.applied_storeys)}" if boq.applied_storeys else "",
                f"sections {', '.join(boq.applied_sections)}" if boq.applied_sections else "",
            ])), note)]

    for s in populated:
        story += [PageBreak(), Paragraph(f"Section {s.code} — {s.title}", h)]
        rows = [["Item", "Description", "Storey", "Qty", "Unit", "Rate (KES)", "Amount (KES)"]]
        for i in s.items:
            rows.append([i.ref, Paragraph(i.description, cell), i.storey, f"{i.quantity:,.3f}", i.unit, _money(i.rate_KES), _money(i.amount_KES)])
        rows.append(["", f"Section {s.code} total (KES)", "", "", "", "", _money(s.total_KES)])
        story.append(_table(rows, [18 * mm, 126 * mm, 30 * mm, 26 * mm, 16 * mm, 30 * mm, 31 * mm], (3, 5, 6), (len(rows) - 1,)))

    if not populated:
        story.append(Paragraph("No quantities measured for this project.", note))

    doc.build(story, canvasmaker=lambda *a, **k: _NumberedCanvas(*a, boq=boq, **k))
    return buf.getvalue()
