"""BOQ -> zip containing BOQ.xlsx and BOQ.pdf."""
from __future__ import annotations

import io
import zipfile
from xml.sax.saxutils import escape

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle

HEADERS = ["Item code", "Description", "Quantity", "Unit", "Rate (KES)", "Amount (KES)"]


def _note(boq: dict) -> str:
    n = boq["unrated_count"]
    return f"INCOMPLETE TOTAL: {n} item(s) have no rate" if n else ""


def to_xlsx(project_id: str, boq: dict) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "BOQ"

    def text(row: int, col: int, value: str, bold: bool = False):
        cell = ws.cell(row, col, value)
        cell.data_type = "s"  # never interpret user text as a formula
        cell.font = Font(bold=bold)
        return cell

    text(1, 1, f"Bill of Quantities: {project_id}", True)
    for c, header in enumerate(HEADERS, 1):
        text(3, c, header, True)

    r, section, amount_cells = 4, None, []
    for item in boq["items"]:
        if item["section"] != section:
            section = item["section"]
            text(r, 1, f"{section}  {item['section_title']}", True)
            r += 1
        text(r, 1, item["item_code"])
        text(r, 2, item["description"]).alignment = Alignment(wrap_text=True)
        ws.cell(r, 3, item["quantity"]).number_format = "#,##0.00"
        text(r, 4, item["unit"])
        if item["rate_KES"] is not None:
            ws.cell(r, 5, item["rate_KES"]).number_format = "#,##0.00"
            ws.cell(r, 6, f"=ROUND(C{r}*E{r},2)").number_format = "#,##0.00"
            amount_cells.append(f"F{r}")
        elif not item["informational"]:
            text(r, 5, "NO RATE")
        r += 1

    text(r + 1, 5, "TOTAL KES", True)
    total = ws.cell(r + 1, 6, f"=SUM({','.join(amount_cells)})" if 0 < len(amount_cells) <= 250
                    else f"=SUM(F4:F{max(r - 1, 4)})")
    total.number_format, total.font = "#,##0.00", Font(bold=True)
    if _note(boq):
        text(r + 2, 1, _note(boq), True)

    for col, width in zip("ABCDEF", (28, 52, 14, 8, 16, 18)):
        ws.column_dimensions[col].width = width
    ws.freeze_panes = "A4"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def to_pdf(project_id: str, boq: dict) -> bytes:
    styles = getSampleStyleSheet()
    cell = styles["BodyText"]

    def fmt(v):
        return "" if v is None else f"{v:,.2f}"

    data, section_rows, section = [HEADERS], [], None
    for item in boq["items"]:
        if item["section"] != section:
            section = item["section"]
            section_rows.append(len(data))
            data.append([f"{section}  {item['section_title']}", "", "", "", "", ""])
        no_rate = item["rate_KES"] is None and not item["informational"]
        data.append([
            Paragraph(escape(item["item_code"]), cell), Paragraph(escape(item["description"]), cell),
            fmt(item["quantity"]), item["unit"],
            "NO RATE" if no_rate else fmt(item["rate_KES"]), fmt(item["amount_KES"]),
        ])
    data.append(["", "", "", "", "TOTAL KES", fmt(boq["total_KES"])])

    table = Table(data, colWidths=[160, 280, 80, 40, 85, 100], repeatRows=1)
    table.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
        ("ALIGN", (2, 1), (2, -1), "RIGHT"), ("ALIGN", (4, 1), (5, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        *[("SPAN", (0, i), (-1, i)) for i in section_rows],
        *[("BACKGROUND", (0, i), (-1, i), colors.whitesmoke) for i in section_rows],
    ]))
    story = [Paragraph(escape(f"Bill of Quantities: {project_id}"), styles["Title"]), table]
    if _note(boq):
        story.append(Paragraph(_note(boq), styles["Heading3"]))
    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=30, rightMargin=30).build(story)
    return buf.getvalue()


def to_zip(project_id: str, boq: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("BOQ.xlsx", to_xlsx(project_id, boq))
        z.writestr("BOQ.pdf", to_pdf(project_id, boq))
    return buf.getvalue()
