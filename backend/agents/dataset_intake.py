"""Check factory data supplied by a user before it is stored. Uses the same rules as the Data Quality Agent."""
from __future__ import annotations

import math
from typing import Any

from pydantic import ValidationError

from core.dataset_workbook import MAX_ROWS
from core.domain import FactoryDataset, Scenario
from core.problem import build_problem

from .data_quality import (inspect_payload, material_sufficiency, order_windows, plausibility, referential_integrity,
                           routing_coverage, tariff_coverage)

MAX_PROBLEMS = 30


class DatasetRejected(ValueError):
    """The data cannot be planned with. `problems` holds one message per line."""

    def __init__(self, problems: list[str]) -> None:
        more = len(problems) - MAX_PROBLEMS
        self.problems = problems[:MAX_PROBLEMS] + ([f"... and {more} more problem(s)"] if more > 0 else [])
        super().__init__("\n".join(self.problems))


def _label(payload: dict[str, Any], path: str) -> str:
    """'orders[2].due_hour' -> 'orders row 3 (SO-103), due_hour'"""
    table, _, rest = path.partition("[")
    if not rest:
        return path
    index, _, field = rest.partition("]")
    row = payload[table][int(index)]
    rid = row.get("id") if isinstance(row, dict) else None
    return f"{table} row {int(index) + 1}" + (f" ({rid})" if rid else "") + (f", {field.lstrip('.')}" if field.lstrip(".") else "")


def _non_finite(value: Any, path: str = "") -> list[str]:
    if isinstance(value, float) and not math.isfinite(value):
        return [f"{path}: the value must be a finite number"]
    items = value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else ()
    return [p for k, v in items for p in _non_finite(v, f"{path}.{k}" if path else str(k))]


def check_dataset(payload: dict[str, Any], dataset_id: str) -> tuple[FactoryDataset, list[str]]:
    """Return the checked data set and its warnings, or raise DatasetRejected with every problem found."""
    if not isinstance(payload.get("info"), dict):
        raise DatasetRejected(["info: the factory information is missing"])
    too_long = [f"{k}: more than {MAX_ROWS} rows" for k, v in payload.items() if isinstance(v, list) and len(v) > MAX_ROWS]
    if too_long:
        raise DatasetRejected(too_long)
    payload = {**payload, "info": {**payload["info"], "id": dataset_id}}
    report = inspect_payload(payload)
    if report["invalid_records"]:
        raise DatasetRejected([f"{_label(payload, e['path'])}: {e['message']}" for r in report["invalid_records"]
                               for e in (r["errors"] if isinstance(r["errors"][0], dict) else [{"path": r["path"], "message": r["errors"][0]}])])
    try:
        ds = FactoryDataset.model_validate(payload)
    except ValidationError as exc:
        raise DatasetRejected([f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()]) from exc
    problems = _non_finite(ds.model_dump(mode="python"))
    if problems:
        raise DatasetRejected(problems)
    issues = (referential_integrity(ds) + routing_coverage(ds) + tariff_coverage(ds) + plausibility(ds)
              + order_windows(ds, Scenario()))
    critical = [i["message"] for i in issues if i["severity"] == "CRITICAL"]
    if critical:
        raise DatasetRejected(list(dict.fromkeys(critical)))
    try:
        build_problem(ds)
    except Exception as exc:  # noqa: BLE001 - anything the planner cannot model must not be stored
        raise DatasetRejected([f"The planning model cannot be built from this data: {exc}"]) from exc
    warnings = [i["message"] for i in issues if i["severity"] == "WARNING"]
    warnings += [f"{m['material']}: {m['min_required_kg']} kg required, {m['available_in_horizon_kg']} kg available in the horizon"
                 for m in material_sufficiency(ds, Scenario()) if not m["sufficient"]]
    return ds, warnings
