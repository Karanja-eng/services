"""Excel export: Summary sheet + one sheet per populated CSMM section."""
from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from .models import Boq

BRAND_PURPLE = "6B46C1"  # Fundi Studio brand
HEADER_FILL = PatternFill("solid", start_color=BRAND_PURPLE, end_color=BRAND_PURPLE)
HEADER_FONT = Font(bold=True, color="FFFFFF")
TITLE_FONT = Font(bold=True, size=14)
TOTAL_FONT = Font(bold=True)
TOP_BORDER = Border(top=Side(style="thin"))
QTY_FMT = "#,##0.000"
MONEY_FMT = "#,##0.00"

SECTION_HEADERS = ["Item", "Description", "Storey", "Qty", "Unit", "Rate (KES)", "Amount (KES)"]
SUMMARY_HEADERS = ["Section", "Description", "Amount (KES)", "% of total"]
HEADER_ROW = 5


def _header(ws: Worksheet, row: int, labels: list[str]) -> None:
    for col, label in enumerate(labels, start=1):
        cell = ws.cell(row=row, column=col, value=label)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="center" if col > 2 else "left", vertical="center")


def _title_block(ws: Worksheet, boq: Boq, title: str) -> None:
    ws["A1"] = title
    ws["A1"].font = TITLE_FONT
    p = boq.project
    ws["A2"] = f"Project: {p.name}" + (f"   Client: {p.client}" if p.client else "")
    ws["A3"] = f"All amounts in KES. Rates: {boq.rate_table.market} {boq.rate_table.effective_year} (v{boq.rate_table.version}). Generated {boq.generated_at:%Y-%m-%d %H:%M} UTC."


def _autofit(ws: Worksheet, first_data_row: int, cap: int = 70) -> None:
    """Width = longest cell in the header and data rows, so title lines do not stretch columns."""
    widths: dict[int, int] = {}
    for row in ws.iter_rows(min_row=first_data_row - 1):
        for cell in row:
            if cell.value is None:
                continue
            if isinstance(cell.value, str) and cell.value.startswith("="):
                length = 16  # formulas show a formatted number
            elif isinstance(cell.value, float):
                length = len(f"{cell.value:,.3f}")
            else:
                length = len(str(cell.value))
            widths[cell.column] = max(widths.get(cell.column, 0), length)
    for col, width in widths.items():
        ws.column_dimensions[get_column_letter(col)].width = min(width + 3, cap)


def _quote(sheet: str) -> str:
    return "'" + sheet.replace("'", "''") + "'"


def build_workbook(boq: Boq) -> bytes:
    wb = Workbook()
    summary = wb.active
    summary.title = "Summary"
    populated = [s for s in boq.sections if s.items]

    # --- one sheet per populated section; remember each total cell for the summary
    total_cells: dict[str, str] = {}
    for section in populated:
        ws = wb.create_sheet(section.sheet_name)
        _title_block(ws, boq, f"Section {section.code} — {section.title}")
        _header(ws, HEADER_ROW, SECTION_HEADERS)
        first = HEADER_ROW + 1
        for offset, item in enumerate(section.items):
            r = first + offset
            ws.cell(r, 1, item.ref)
            ws.cell(r, 2, item.description)
            ws.cell(r, 3, item.storey)
            ws.cell(r, 4, item.quantity).number_format = QTY_FMT
            ws.cell(r, 5, item.unit).alignment = Alignment(horizontal="center")
            ws.cell(r, 6, item.rate_KES).number_format = MONEY_FMT
            ws.cell(r, 7, f"=ROUND(D{r}*F{r},2)").number_format = MONEY_FMT
        last = first + len(section.items) - 1
        total_row = last + 1
        label = ws.cell(total_row, 2, f"Section {section.code} total (KES)")
        total = ws.cell(total_row, 7, f"=SUM(G{first}:G{last})")
        total.number_format = MONEY_FMT
        for c in range(1, 8):
            ws.cell(total_row, c).font = TOTAL_FONT
            ws.cell(total_row, c).border = TOP_BORDER
        label.alignment = Alignment(horizontal="right")
        ws.freeze_panes = ws.cell(first, 1)
        _autofit(ws, first)
        total_cells[section.code] = f"{_quote(section.sheet_name)}!G{total_row}"

    # --- summary
    _title_block(summary, boq, "Bill of Quantities — Summary")
    _header(summary, HEADER_ROW, SUMMARY_HEADERS)
    first = HEADER_ROW + 1
    last = first + max(len(populated), 1) - 1
    total_row = last + 1
    for offset, section in enumerate(populated):
        r = first + offset
        summary.cell(r, 1, section.code)
        summary.cell(r, 2, section.title)
        summary.cell(r, 3, f"={total_cells[section.code]}").number_format = MONEY_FMT
        summary.cell(r, 4, f"=IF(C${total_row}=0,0,C{r}/C${total_row})").number_format = "0.0%"
    if populated:
        summary.cell(total_row, 2, "GRAND TOTAL (KES)").alignment = Alignment(horizontal="right")
        summary.cell(total_row, 3, f"=SUM(C{first}:C{last})").number_format = MONEY_FMT
        summary.cell(total_row, 4, f"=SUM(D{first}:D{last})").number_format = "0.0%"
        for c in range(1, 5):
            summary.cell(total_row, c).font = TOTAL_FONT
            summary.cell(total_row, c).border = TOP_BORDER
    else:
        summary.cell(first, 2, "No quantities measured for this project.")
    summary.freeze_panes = summary.cell(first, 1)
    _autofit(summary, first)

    wb.calculation.fullCalcOnLoad = True
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
