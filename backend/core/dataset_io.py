"""Read / write a factory dataset as a folder of CSV files + factory.json."""
from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from .domain import FactoryDataset

TABLES: dict[str, str] = {
    "machines": "machines.csv",
    "products": "products.csv",
    "routings": "routings.csv",
    "orders": "orders.csv",
    "materials": "materials.csv",
    "deliveries": "material_deliveries.csv",
    "tariff": "tariff_periods.csv",
    "downtimes": "downtimes.csv",
    "changeovers": "changeovers.csv",
}


def _clean(row: dict[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        if k is None:
            continue
        v = (v or "").strip()
        out[k.strip()] = None if v == "" else v
    return out


def load_dataset(folder: str | Path) -> FactoryDataset:
    folder = Path(folder)
    info = json.loads((folder / "factory.json").read_text(encoding="utf-8"))
    payload: dict[str, Any] = {"info": info}
    for key, fname in TABLES.items():
        path = folder / fname
        rows: list[dict[str, Any]] = []
        if path.exists():
            with path.open(newline="", encoding="utf-8") as fh:
                rows = [_clean(r) for r in csv.DictReader(fh)]
        payload[key] = rows
    return FactoryDataset.model_validate(payload)


def write_dataset(ds: FactoryDataset, folder: str | Path) -> None:
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "factory.json").write_text(
        json.dumps(ds.info.model_dump(mode="json"), indent=2), encoding="utf-8"
    )
    for key, fname in TABLES.items():
        items = getattr(ds, key)
        if not items:
            continue
        rows = [i.model_dump(mode="json") for i in items]
        with (folder / fname).open("w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
            w.writeheader()
            for r in rows:
                w.writerow({k: ("" if v is None else v) for k, v in r.items()})
