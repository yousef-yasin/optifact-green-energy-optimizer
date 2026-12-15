"""Mission reports: PDF (ReportLab + matplotlib chart), XLSX (openpyxl), CSV."""
from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta
from typing import Any
from xml.sax.saxutils import escape

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from openpyxl import Workbook  # noqa: E402
from openpyxl.styles import Alignment, Font, PatternFill  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.platypus import (Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer,  # noqa: E402
                                Table, TableStyle)

FOREST = colors.HexColor("#0F3D2E")
ORANGE = colors.HexColor("#F28C28")
LIGHT = colors.HexColor("#EEF3EF")


def _ts(t0: datetime, slot: int, sm: int) -> str:
    return (t0 + timedelta(minutes=slot * sm)).strftime("%a %d %b %H:%M")


def _text(value: Any) -> str:
    """Names, notices and narratives are data: never let them act as ReportLab markup."""
    return escape(str(value or "")).replace("\n", "<br/>")


def _data_label(info: dict[str, Any]) -> str:
    return "Synthetic data notice" if info.get("is_synthetic", True) else "User-provided data, simulated results"


def report_bundle(data: dict[str, Any]) -> dict[str, Any]:
    """`data` is produced by the API: mission, dataset info, plan, baseline, decisions, audit."""
    return data


def _kpi_rows(plan: dict[str, Any], base: dict[str, Any] | None) -> list[list[str]]:
    keys = [("total_kwh", "Electricity consumption (kWh)"), ("electricity_cost_jod", "Electricity cost (JOD)"),
            ("peak_kwh", "Peak-period energy (kWh)"), ("off_peak_kwh", "Off-peak energy (kWh)"),
            ("max_demand_kw", "Max 15-min demand (kW)"), ("waste_kg", "Material waste (kg)"),
            ("energy_intensity_kwh_per_kg", "Energy intensity (kWh/kg)"),
            ("energy_intensity_kwh_per_1000_units", "Energy intensity (kWh/1000 units)"),
            ("material_yield_pct", "Material yield (%)"), ("changeover_count", "Changeovers"),
            ("makespan_hours", "Makespan (h)")]
    rows = [["Indicator", "Baseline (EDD)", "Plan", "Change"]]
    for k, label in keys:
        p = plan["kpis"][k]
        b = base["kpis"][k] if base else None
        if b is None:
            rows.append([label, "-", f"{p:,.2f}", "-"])
        else:
            pct = f"{(p - b) / b * 100:+.1f}%" if b else "-"
            rows.append([label, f"{b:,.2f}", f"{p:,.2f}", f"{p - b:+,.2f} ({pct})"])
    return rows


def _co2e(k: dict[str, Any], base: dict[str, Any] | None) -> str:
    c = k.get("co2e")
    if not c:
        return f"{k['co2e_status']}."
    before = ((base or {}).get("kpis") or {}).get("co2e")
    return (f"{c['kg']:,.1f} kg" + (f" (baseline {before['kg']:,.1f} kg)" if before else "")
            + f", estimated with {c['factor_kg_per_kwh']} kg/kWh. Source: {c['source']}.")


def _chart(plan: dict[str, Any], base: dict[str, Any] | None) -> io.BytesIO:
    fig, ax = plt.subplots(figsize=(7.2, 2.4), dpi=150)
    hp = plan["kpis"]["hourly_profile"]
    hours = [h["hour"] for h in hp]
    band_col = {"PEAK": "#F9D7B5", "SHOULDER": "#F3F1E8", "OFF_PEAK": "#DCEBE1"}
    for h in hp:
        ax.axvspan(h["hour"], h["hour"] + 1, color=band_col[h["band"]], lw=0)
    if base:
        ax.step(hours, [h["kwh"] for h in base["kpis"]["hourly_profile"]], where="post", color="#8A8F8C",
                lw=1.2, label="Baseline (EDD)")
    ax.step(hours, [h["kwh"] for h in hp], where="post", color="#0F3D2E", lw=1.6, label="Plan")
    ax.set_xlabel("Hour of horizon (shading: orange = peak, green = off-peak tariff)", fontsize=7)
    ax.set_ylabel("kWh per hour", fontsize=7)
    ax.tick_params(labelsize=7)
    ax.set_xlim(0, len(hours))
    ax.legend(fontsize=7, frameon=False, loc="upper right")
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    fig.tight_layout()
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    buf.seek(0)
    return buf


def build_pdf(d: dict[str, Any]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm,
                            bottomMargin=14 * mm, title=f"OPTIFACT report {d['mission']['id']}",
                            author="OPTIFACT")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Title"], textColor=FOREST, fontSize=17, alignment=0, spaceAfter=2)
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], textColor=FOREST, fontSize=11.5, spaceBefore=8, spaceAfter=4)
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=8.6, leading=11.2)
    small = ParagraphStyle("s", parent=body, fontSize=7.4, leading=9.2, textColor=colors.HexColor("#4A524E"))
    warn = ParagraphStyle("w", parent=body, backColor=colors.HexColor("#FFF4E6"), borderColor=ORANGE,
                          borderWidth=0.6, borderPadding=4, fontSize=8)

    def table(rows: list[list[Any]], widths: list[float] | None = None, font: float = 7.6) -> Table:
        t = Table(rows, colWidths=widths, repeatRows=1)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), FOREST), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTSIZE", (0, 0), (-1, -1), font), ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#C9D3CD")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
        return t

    m, plan, base, info = d["mission"], d["plan"], d.get("baseline"), d["dataset_info"]
    el: list[Any] = [Paragraph("OPTIFACT: Green Production Decision Report", h1),
                     Paragraph(f"Mission <b>{m['id']}</b> - {_text(m['name'])} | Plan <b>{plan['id']}</b> "
                               f"(v{plan['version']}, {plan['kind']}, status <b>{plan['status']}</b>) | "
                               f"generated {datetime.now().strftime('%Y-%m-%d %H:%M')}", small),
                     Spacer(1, 4),
                     Paragraph(f"<b>{_data_label(info).upper()}.</b> {_text(info['data_notice'])} "
                               f"{_text(info.get('tariff_notice'))}", warn), Spacer(1, 4)]
    s = plan.get("solver") or {}
    el.append(Paragraph("1. Decision summary", h2))
    if s:
        el.append(Paragraph(
            f"Solver: {s.get('engine')} | status <b>{s.get('status')}</b> | objective {s.get('objective_value')} | "
            f"bound {s.get('best_bound')} | gap {s.get('gap_pct')}% | runtime {s.get('wall_time_s')} s | "
            f"{s.get('num_variables')} variables, {s.get('num_constraints')} constraints.", body))
    if plan.get("explanation"):
        el.append(Spacer(1, 3))
        el.append(Paragraph(_text(plan["explanation"].get("text")), body))
    el.append(Paragraph("2. Baseline vs plan (energy, cost and waste reported separately)", h2))
    el.append(table(_kpi_rows(plan, base), [70 * mm, 32 * mm, 32 * mm, 44 * mm]))
    k = plan["kpis"]
    el.append(Spacer(1, 3))
    el.append(Paragraph(f"CO2e: {_text(_co2e(k, base))}", small))
    el.append(Paragraph("3. Hourly electricity profile", h2))
    el.append(Image(_chart(plan, base), width=178 * mm, height=59 * mm))
    el.append(Paragraph("4. Independent validation", h2))
    rows = [["ID", "Check", "Result", "Violations"]]
    for c in plan["validation"].get("checks", []):
        rows.append([c["id"], Paragraph(_text(c["name"]), small), "PASS" if c["passed"] else "FAIL",
                     Paragraph(_text("; ".join(c["violations"][:3])) or "-", small)])
    el.append(table(rows, [12 * mm, 78 * mm, 16 * mm, 72 * mm]))
    el.append(Paragraph("5. Production schedule", h2))
    t0 = datetime.fromisoformat(info["horizon_start"])
    sm = info["slot_minutes"]
    rows = [["Operation", "Machine", "Product", "Qty", "Start", "End", "kWh", "Scrap kg"]]
    for o in sorted(plan["schedule"]["operations"], key=lambda r: (r["start"], r["machine_id"])):
        rows.append([o["op_id"], o["machine_id"], o["product_id"], f"{o['quantity']:,}", _ts(t0, o["start"], sm),
                     _ts(t0, o["end"], sm), f"{o['kwh']:.1f}", f"{o['scrap_kg']:.1f}"])
    el.append(table(rows, [26 * mm, 16 * mm, 26 * mm, 18 * mm, 28 * mm, 28 * mm, 16 * mm, 18 * mm], 7))
    if plan["schedule"]["changeovers"]:
        el.append(Spacer(1, 4))
        rows = [["Machine", "From", "To", "Start", "Minutes", "kWh", "Purge kg"]]
        for c in plan["schedule"]["changeovers"]:
            rows.append([c["machine_id"], c["from_product_id"], c["to_product_id"], _ts(t0, c["start"], sm),
                         c["minutes"], f"{c['kwh']:.1f}", f"{c['purge_kg']:.1f}"])
        el.append(KeepTogether([Paragraph("Changeovers", body), table(rows)]))
    el.append(Paragraph("6. Human decisions and audit trail", h2))
    rows = [["Time (UTC)", "Actor", "Event", "Entity"]]
    for a in d.get("audit", [])[-30:]:
        rows.append([a["ts"][:19].replace("T", " "), a["actor"], a["event"], a["entity_id"]])
    el.append(table(rows, [36 * mm, 36 * mm, 50 * mm, 56 * mm]))
    if not any(x["action"] == "APPROVE" for x in d.get("decisions", [])):
        el.append(Spacer(1, 3))
        el.append(Paragraph("<b>This plan has NOT been approved by a human and must not be executed.</b>", warn))

    def footer(canvas, _doc):  # noqa: ANN001
        canvas.saveState()
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(colors.HexColor("#6B746F"))
        canvas.drawString(16 * mm, 8 * mm, f"OPTIFACT - The Green Industrial Decision Engine | {_data_label(info)}")
        canvas.drawRightString(194 * mm, 8 * mm, f"page {_doc.page}")
        canvas.restoreState()

    doc.build(el, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


def build_xlsx(d: dict[str, Any]) -> bytes:
    wb = Workbook()
    hdr_fill = PatternFill("solid", fgColor="0F3D2E")
    hdr_font = Font(color="FFFFFF", bold=True)

    def sheet(title: str, rows: list[list[Any]], first: bool = False) -> None:
        ws = wb.active if first else wb.create_sheet()
        ws.title = title
        for r in rows:
            ws.append(r)
        for row in ws.iter_rows():
            for c in row:
                if c.data_type == "f":  # text such as a reviewer called "=1+1" must stay text, not become a formula
                    c.data_type = "s"
        for c in ws[1]:
            c.fill, c.font = hdr_fill, hdr_font
            c.alignment = Alignment(vertical="center")
        for col in ws.columns:
            width = max(len(str(c.value)) if c.value is not None else 0 for c in col)
            ws.column_dimensions[col[0].column_letter].width = min(60, max(10, width + 2))
        ws.freeze_panes = "A2"

    plan, base, info = d["plan"], d.get("baseline"), d["dataset_info"]
    s = plan.get("solver") or {}
    sheet("Summary", [["Field", "Value"], ["Mission", d["mission"]["id"]], ["Plan", plan["id"]],
                      ["Plan status", plan["status"]], ["Plan kind", plan["kind"]], ["Version", plan["version"]],
                      ["Solver", s.get("engine")], ["Solver status", s.get("status")],
                      ["Objective", s.get("objective_value")], ["Best bound", s.get("best_bound")],
                      ["Gap %", s.get("gap_pct")], ["Runtime s", s.get("wall_time_s")],
                      ["Validation", plan["validation"].get("summary")], ["CO2e", _co2e(plan["kpis"], base)],
                      ["DATA NOTICE", info["data_notice"]], ["TARIFF NOTICE", info.get("tariff_notice")],
                      ["Explanation", (plan.get("explanation") or {}).get("text", "")]], first=True)
    rows = [["Indicator", "Baseline", "Plan", "Delta", "Delta %"]]
    for k, v in plan["kpis"].items():
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            b = base["kpis"].get(k) if base else None
            rows.append([k, b, v, (v - b) if isinstance(b, (int, float)) else None,
                         round((v - b) / b * 100, 3) if isinstance(b, (int, float)) and b else None])
    sheet("KPIs", rows)
    t0 = datetime.fromisoformat(info["horizon_start"])
    sm = info["slot_minutes"]
    rows = [["Operation", "Order", "Stage", "Machine", "Product", "Quantity", "Start", "End", "Hours", "kWh",
             "Scrap kg"]]
    for o in sorted(plan["schedule"]["operations"], key=lambda r: (r["machine_id"], r["start"])):
        rows.append([o["op_id"], o["order_id"], o["stage"], o["machine_id"], o["product_id"], o["quantity"],
                     (t0 + timedelta(minutes=o["start"] * sm)).strftime("%Y-%m-%d %H:%M"),
                     (t0 + timedelta(minutes=o["end"] * sm)).strftime("%Y-%m-%d %H:%M"),
                     o["duration"] * sm / 60, round(o["kwh"], 3), round(o["scrap_kg"], 3)])
    sheet("Schedule", rows)
    rows = [["Machine", "From", "To", "Start", "Minutes", "kWh", "Purge kg"]]
    for c in plan["schedule"]["changeovers"]:
        rows.append([c["machine_id"], c["from_product_id"], c["to_product_id"],
                     (t0 + timedelta(minutes=c["start"] * sm)).strftime("%Y-%m-%d %H:%M"), c["minutes"],
                     round(c["kwh"], 3), c["purge_kg"]])
    sheet("Changeovers", rows)
    rows = [["Hour", "Tariff band", "Price JOD/kWh", "Plan kWh", "Plan cost JOD", "Baseline kWh"]]
    bh = base["kpis"]["hourly_profile"] if base else []
    for i, h in enumerate(plan["kpis"]["hourly_profile"]):
        rows.append([h["hour"], h["band"], h["price"], h["kwh"], h["cost_jod"], bh[i]["kwh"] if bh else None])
    sheet("Hourly energy", rows)
    rows = [["ID", "Check", "Passed", "Checked", "Violations"]]
    for c in plan["validation"].get("checks", []):
        rows.append([c["id"], c["name"], c["passed"], c["checked"], "; ".join(c["violations"])])
    sheet("Validation", rows)
    rows = [["Time", "Actor", "Event", "Entity type", "Entity", "Details"]]
    for a in d.get("audit", []):
        rows.append([a["ts"], a["actor"], a["event"], a["entity_type"], a["entity_id"], str(a["details"])[:500]])
    sheet("Audit", rows)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def build_csv(d: dict[str, Any]) -> bytes:
    plan, info = d["plan"], d["dataset_info"]
    t0 = datetime.fromisoformat(info["horizon_start"])
    sm = info["slot_minutes"]
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["# OPTIFACT schedule export | plan", plan["id"], "status", plan["status"],
                "| SYNTHETIC DATA - simulated results" if info.get("is_synthetic", True)
                else "| USER-PROVIDED DATA - simulated results"])
    w.writerow(["op_id", "order_id", "stage", "machine_id", "product_id", "quantity", "start", "end",
                "duration_h", "kwh", "scrap_kg", "due"])
    for o in sorted(plan["schedule"]["operations"], key=lambda r: (r["start"], r["machine_id"])):
        w.writerow([o["op_id"], o["order_id"], o["stage"], o["machine_id"], o["product_id"], o["quantity"],
                    (t0 + timedelta(minutes=o["start"] * sm)).isoformat(),
                    (t0 + timedelta(minutes=o["end"] * sm)).isoformat(), o["duration"] * sm / 60,
                    round(o["kwh"], 3), round(o["scrap_kg"], 3),
                    (t0 + timedelta(minutes=o["due"] * sm)).isoformat()])
    return out.getvalue().encode("utf-8")
