"""Rebuild the generated submission files. Needs no server and no database.

  artifacts/OPTIFACT_Technical_Description.pdf   from docs/TECHNICAL_DESCRIPTION.md; fails unless it has exactly two pages
  datasets/judge_inputs/*.xlsx                   the demo plant, a changed copy and an invalid copy, ready to import

Usage:  backend\\.venv\\Scripts\\python.exe scripts\\build_submission_files.py
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("OPTIFACT_LLM_MODE", "off")

from pypdf import PdfReader  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle  # noqa: E402

from core.dataset_io import load_dataset  # noqa: E402
from core.dataset_workbook import write_workbook  # noqa: E402

GREEN = colors.HexColor("#0F3D2E")


def inline(text: str) -> str:
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return re.sub(r"`(.+?)`", r'<font face="Courier">\1</font>', re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text))


def build_pdf(md: Path, pdf: Path) -> int:
    """Render the small Markdown subset the description uses: headings, paragraphs, bullets and tables."""
    body = ParagraphStyle("body", fontName="Helvetica", fontSize=8.9, leading=11.6, spaceAfter=4)
    cell = ParagraphStyle("cell", parent=body, fontSize=8, leading=9.8, spaceAfter=0)
    head = ParagraphStyle("head", parent=cell, textColor=colors.white, fontName="Helvetica-Bold")
    h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=15, leading=19, textColor=GREEN, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=h1, fontSize=10.6, leading=13, spaceBefore=6, spaceAfter=2)
    flow = []
    for block in re.split(r"\n\s*\n", md.read_text(encoding="utf-8").strip()):
        lines = block.split("\n")
        if block.startswith("# "):
            flow.append(Paragraph(inline(block[2:]), h1))
        elif block.startswith("## "):
            flow.append(Paragraph(inline(block[3:]), h2))
        elif block.startswith("|"):
            rows = [[c.strip() for c in x.strip().strip("|").split("|")] for x in lines if not re.match(r"^\|[\s:|-]+\|$", x)]
            t = Table([[Paragraph(inline(c), head if i == 0 else cell) for c in r] for i, r in enumerate(rows)],
                      colWidths=[178 * mm / len(rows[0])] * len(rows[0]), spaceAfter=5)
            t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), GREEN), ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#C9D3CD")),
                                   ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
            flow.append(t)
        elif block.startswith("- "):
            flow += [Paragraph(inline(x[2:]), ParagraphStyle("li", parent=body, leftIndent=10, spaceAfter=2), bulletText="•") for x in lines]
        else:
            flow.append(Paragraph(inline(" ".join(lines)), body))
    pdf.parent.mkdir(exist_ok=True)
    SimpleDocTemplate(str(pdf), pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=13 * mm, bottomMargin=12 * mm,
                      title="OPTIFACT technical description", author="OPTIFACT", invariant=1).build(flow)
    return len(PdfReader(str(pdf)).pages)


def build_inputs(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    demo = load_dataset(ROOT / "datasets" / "demo_factory")
    (folder / "1_demo_factory.xlsx").write_bytes(write_workbook(demo))
    changed = demo.model_copy(deep=True)
    changed.info.name = "Judge test plant (changed copy of the synthetic demo)"
    changed.orders[0].quantity_units //= 2
    changed.orders[1].due_hour = 40
    for t in changed.tariff:
        if t.band == "PEAK":
            t.price_jod_per_kwh = 0.2
    (folder / "2_changed_factory.xlsx").write_bytes(write_workbook(changed))
    bad = demo.model_copy(deep=True)  # assignments are not validated, so the file can carry wrong values on purpose
    bad.info.name = "Invalid example"
    bad.orders[0].quantity_units = -500
    bad.orders[2].due_hour = -1
    (folder / "3_invalid_factory.xlsx").write_bytes(write_workbook(bad))


def main() -> None:
    pdf = ROOT / "artifacts" / "OPTIFACT_Technical_Description.pdf"
    pages = build_pdf(ROOT / "docs" / "TECHNICAL_DESCRIPTION.md", pdf)
    build_inputs(ROOT / "datasets" / "judge_inputs")
    print(f"{pdf.relative_to(ROOT)}: {pages} pages; datasets/judge_inputs: 3 workbooks")
    if pages != 2:
        raise SystemExit("The technical description must have exactly two pages.")


if __name__ == "__main__":
    main()
