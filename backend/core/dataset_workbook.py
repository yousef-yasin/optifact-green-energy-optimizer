"""Factory data as one Excel workbook: download it, edit it, import it again.

One sheet per table plus a "factory" sheet with field / value rows. Every cell is read as text and then checked by the
domain model, exactly like the CSV files, so Excel cannot change a type behind the user's back.
"""
from __future__ import annotations

import io
import zipfile
from datetime import datetime
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill

from .dataset_io import TABLES
from .domain import (Changeover, Downtime, FactoryDataset, FactoryInfo, Machine, Material, MaterialDelivery, Order,
                     Product, Routing, TariffPeriod)

TABLE_MODELS = {"machines": Machine, "products": Product, "routings": Routing, "orders": Order, "materials": Material,
                "deliveries": MaterialDelivery, "tariff": TariffPeriod, "downtimes": Downtime, "changeovers": Changeover}
MAX_FILE_BYTES = 5_000_000
MAX_UNPACKED_BYTES = 50_000_000
MAX_ROWS = 2000
HELP = [["OPTIFACT factory data"], ["Edit the sheets and import the file again under Factory data. Keep the sheet and column names."],
        ["Hours (release_hour, due_hour, start_hour ...) count from horizon_start. Tariff hours are clock hours, 0 to 24."],
        ["Each product needs a routing on at least one FORMING and one FINISHING machine."],
        ["Importing always creates a new data set; the original is kept."]]


class WorkbookError(ValueError):
    """The file cannot be read as a factory workbook. `problems` holds one message per line."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("\n".join(problems))
        self.problems = problems


def _cell(v: Any) -> str | None:
    if isinstance(v, datetime):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    text = "" if v is None else str(v).strip()
    return text or None


def write_workbook(ds: FactoryDataset) -> bytes:
    wb = Workbook()
    wb.active.title = "README"
    for row in HELP:
        wb.active.append(row)
    wb.active.column_dimensions["A"].width = 110
    info = ds.info.model_dump(mode="json")
    sheets = {"factory": [["field", "value"], *[[k, v] for k, v in info.items() if k != "id"]]}
    for key, model in TABLE_MODELS.items():
        cols = list(model.model_fields)
        sheets[key] = [cols, *[[r.model_dump(mode="json")[c] for c in cols] for r in getattr(ds, key)]]
    for title, rows in sheets.items():
        ws = wb.create_sheet(title)
        for row in rows:
            ws.append(row)
        for row in ws.iter_rows():
            for c in row:
                if c.data_type == "f":  # text that starts with "=" must stay text
                    c.data_type = "s"
        for c in ws[1]:
            c.font, c.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="0F3D2E")
        for col in ws.columns:
            ws.column_dimensions[col[0].column_letter].width = min(60, max(12, max(len(str(c.value or "")) for c in col) + 2))
        ws.freeze_panes = "A2"
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def read_workbook(content: bytes) -> dict[str, Any]:
    """Return the raw payload for FactoryDataset. Raises WorkbookError for unreadable files and unknown columns."""
    if len(content) > MAX_FILE_BYTES:
        raise WorkbookError([f"The file is larger than {MAX_FILE_BYTES // 1_000_000} MB."])
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED_BYTES:
                raise WorkbookError(["The workbook is too large when unpacked."])
        wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except WorkbookError:
        raise
    except Exception as exc:  # noqa: BLE001 - openpyxl raises many types for damaged files
        raise WorkbookError(["This is not a readable .xlsx workbook."]) from exc
    problems: list[str] = []
    payload: dict[str, Any] = {}
    try:
        if "factory" in wb.sheetnames:
            rows = [r for r in wb["factory"].iter_rows(min_row=2, max_row=200, max_col=2, values_only=True) if r and _cell(r[0])]
            payload["info"] = {_cell(r[0]): _cell(r[1]) for r in rows if len(r) > 1 and _cell(r[1]) is not None}
            problems += [f"factory: unknown field '{k}'" for k in payload["info"] if k not in FactoryInfo.model_fields]
        else:
            problems.append("The sheet 'factory' is missing.")
        for key, model in TABLE_MODELS.items():
            if key not in wb.sheetnames:
                if FactoryDataset.model_fields[key].is_required():
                    problems.append(f"The sheet '{key}' is missing.")
                continue
            it = wb[key].iter_rows(values_only=True)
            header = [_cell(c) for c in next(it, ())]
            problems += [f"{key}: unknown column '{c}'" for c in header if c and c not in model.model_fields]
            problems += [f"{key}: column '{c}' is missing" for c, f in model.model_fields.items()
                         if f.is_required() and c not in header]
            records = []
            for row in it:
                rec = {h: _cell(v) for h, v in zip(header, row) if h and _cell(v) is not None}
                if rec:
                    records.append(rec)
                if len(records) > MAX_ROWS:
                    problems.append(f"{key}: more than {MAX_ROWS} rows")
                    break
            payload[key] = records
    finally:
        wb.close()
    if problems:
        raise WorkbookError(problems)
    return payload


assert set(TABLE_MODELS) == set(TABLES)  # both formats carry the same tables
