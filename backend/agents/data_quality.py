"""2. Data Quality Agent: integrity, coverage, plausibility and pre-feasibility checks."""
from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from core.domain import (Changeover, Downtime, FactoryDataset, FactoryInfo, Machine, Material,
                         MaterialDelivery, Order, Product, Routing, TariffPeriod)

from . import external_tools
from .base import Agent, AgentOutcome, AgentStatus, MissionState
from .isolated import run_isolated


RECORD_MODELS = {"machines": Machine, "products": Product, "routings": Routing, "orders": Order,
                 "materials": Material, "deliveries": MaterialDelivery, "tariff": TariffPeriod,
                 "downtimes": Downtime, "changeovers": Changeover}


def inspect_payload(payload: Any) -> dict[str, Any]:
    """Inspect raw records before full validation; record validity here is schema-only."""
    valid, invalid, missing = [], [], []
    if not isinstance(payload, dict):
        return {"valid_records": [], "invalid_records": [{"path": "$", "errors": ["Expected an object"]}],
                "missing_fields": [], "valid_count": 0, "invalid_count": 1, "missing_count": 0,
                "scope": "schema validation only"}

    def inspect(path: str, model: type, value: Any) -> None:
        try:
            model.model_validate(value)
            valid.append(path)
        except ValidationError as exc:
            errors = []
            for error in exc.errors(include_url=False, include_input=False, include_context=False):
                loc = ".".join(str(part) for part in error["loc"])
                field_path = f"{path}.{loc}" if loc else path
                if error["type"] == "missing":
                    missing.append(field_path)
                errors.append({"path": field_path, "code": error["type"], "message": error["msg"]})
            invalid.append({"path": path, "errors": errors})

    if "info" in payload:
        inspect("info", FactoryInfo, payload["info"])
    else:
        missing.append("info")
        invalid.append({"path": "info", "errors": [{"path": "info", "code": "missing", "message": "Field required"}]})
    required = {name for name, field in FactoryDataset.model_fields.items() if field.is_required()}
    for key, model in RECORD_MODELS.items():
        if key not in payload:
            if key in required:
                missing.append(key)
                invalid.append({"path": key, "errors": [{"path": key, "code": "missing", "message": "Field required"}]})
            continue
        rows = payload[key]
        if not isinstance(rows, list):
            invalid.append({"path": key, "errors": [{"path": key, "code": "list_type", "message": "Expected a list"}]})
            continue
        for index, row in enumerate(rows):
            inspect(f"{key}[{index}]", model, row)
    return {"valid_records": valid, "invalid_records": invalid, "missing_fields": missing,
            "valid_count": len(valid), "invalid_count": len(invalid), "missing_count": len(missing),
            "scope": "schema validation only; cross-record checks are reported separately"}


def _issue(sev: str, code: str, msg: str) -> dict[str, str]:
    return {"severity": sev, "code": code, "message": msg}


def referential_integrity(ds: FactoryDataset) -> list[dict[str, str]]:
    out = []
    mids = {m.id for m in ds.machines}
    pids = {p.id for p in ds.products}
    mats = {m.id for m in ds.materials}
    for r in ds.routings:
        if r.machine_id not in mids:
            out.append(_issue("CRITICAL", "REF_MACHINE", f"routing references unknown machine {r.machine_id}"))
        if r.product_id not in pids:
            out.append(_issue("CRITICAL", "REF_PRODUCT", f"routing references unknown product {r.product_id}"))
    for o in ds.orders:
        if o.product_id not in pids:
            out.append(_issue("CRITICAL", "REF_PRODUCT", f"order {o.id} references unknown product {o.product_id}"))
    for p in ds.products:
        if p.resin_id not in mats:
            out.append(_issue("CRITICAL", "REF_MATERIAL", f"product {p.id} uses unknown resin {p.resin_id}"))
        if p.masterbatch_id and p.masterbatch_id not in mats:
            out.append(_issue("CRITICAL", "REF_MATERIAL", f"product {p.id} uses unknown masterbatch {p.masterbatch_id}"))
    for d in ds.downtimes:
        if d.machine_id not in mids:
            out.append(_issue("CRITICAL", "REF_MACHINE", f"downtime references unknown machine {d.machine_id}"))
    for d in ds.deliveries:
        if d.material_id not in mats:
            out.append(_issue("CRITICAL", "REF_MATERIAL", f"delivery references unknown material {d.material_id}"))
    for m in ds.machines:
        if m.initial_product_id and m.initial_product_id not in pids:
            out.append(_issue("WARNING", "REF_PRODUCT", f"{m.id} initial product {m.initial_product_id} unknown"))
    for label, records in (("MACHINE", ds.machines), ("PRODUCT", ds.products),
                           ("MATERIAL", ds.materials), ("ORDER", ds.orders)):
        ids = [record.id for record in records]
        if len(ids) != len(set(ids)):
            out.append(_issue("CRITICAL", f"DUPLICATE_{label}", f"duplicate {label.lower()} ids"))
        if not records:
            out.append(_issue("CRITICAL", f"NO_{label}", f"no {label.lower()} records"))
    routes = [(r.product_id, r.machine_id) for r in ds.routings]
    if len(routes) != len(set(routes)):
        out.append(_issue("CRITICAL", "DUPLICATE_ROUTING", "duplicate product/machine routing"))
    for change in ds.changeovers:
        if change.from_product_id not in pids or change.to_product_id not in pids:
            out.append(_issue("CRITICAL", "REF_PRODUCT", "changeover references unknown product"))
    return out


def routing_coverage(ds: FactoryDataset) -> list[dict[str, str]]:
    out = []
    stage = {m.id: m.stage for m in ds.machines}
    for o in ds.orders:
        st = {stage.get(r.machine_id) for r in ds.routings if r.product_id == o.product_id}
        for need in ("FORMING", "FINISHING"):
            if need not in st:
                out.append(_issue("CRITICAL", "NO_ROUTE", f"order {o.id}: no {need.lower()} machine for {o.product_id}"))
    return out


def tariff_coverage(ds: FactoryDataset) -> list[dict[str, str]]:
    periods = sorted(ds.tariff, key=lambda p: p.start_hour)
    out = []
    t = 0.0
    for p in periods:
        if p.start_hour > t + 1e-9:
            out.append(_issue("CRITICAL", "TARIFF_GAP", f"tariff gap {t:.2f}-{p.start_hour:.2f} h"))
        if p.start_hour < t - 1e-9:
            out.append(_issue("CRITICAL", "TARIFF_OVERLAP", f"tariff overlap at {p.start_hour:.2f} h"))
        t = max(t, p.end_hour)
    if t < 24 - 1e-9:
        out.append(_issue("CRITICAL", "TARIFF_GAP", f"tariff gap {t:.2f}-24 h"))
    if not any(p.band == "PEAK" for p in periods):
        out.append(_issue("INFO", "NO_PEAK", "tariff has no PEAK band; peak-shifting has no effect"))
    return out


def plausibility(ds: FactoryDataset) -> list[dict[str, str]]:
    out = []
    H = ds.info.horizon_hours
    for r in ds.routings:
        m = ds.machine(r.machine_id) if any(x.id == r.machine_id for x in ds.machines) else None
        if m and r.run_kw > m.nominal_kw * 1.05:
            out.append(_issue("WARNING", "KW_ABOVE_NOMINAL",
                              f"{r.product_id}@{r.machine_id}: run {r.run_kw} kW exceeds nominal {m.nominal_kw} kW"))
        if r.scrap_rate > 0.15:
            out.append(_issue("WARNING", "HIGH_SCRAP", f"{r.product_id}@{r.machine_id}: scrap {r.scrap_rate:.1%}"))
    for o in ds.orders:
        if o.due_hour > H:
            out.append(_issue("WARNING", "DUE_BEYOND_HORIZON", f"order {o.id} due after horizon end"))
    for d in ds.downtimes:
        if d.end_hour <= d.start_hour:
            out.append(_issue("CRITICAL", "BAD_DOWNTIME", f"{d.machine_id} downtime ends before it starts"))
    # changeover completeness on shared forming machines
    pairs = {(c.from_product_id, c.to_product_id) for c in ds.changeovers}
    stage = {m.id: m.stage for m in ds.machines}
    missing = 0
    for m in ds.machines:
        if stage[m.id] != "FORMING":
            continue
        prods = [r.product_id for r in ds.routings if r.machine_id == m.id]
        missing += sum(1 for a in prods for b in prods if a != b and (a, b) not in pairs)
    if missing:
        out.append(_issue("WARNING", "CHANGEOVER_MISSING",
                          f"{missing} product transitions without changeover data (assumed 0 min, 0 kg)"))
    return out


def order_windows(ds: FactoryDataset, scenario) -> list[dict[str, str]]:  # noqa: ANN001
    out = []
    stage = {m.id: m.stage for m in ds.machines}
    lag_h = ds.info.transfer_lag_minutes / 60
    for o in ds.orders:
        qty = o.quantity_units * scenario.demand_multiplier
        need = lag_h
        for st in ("FORMING", "FINISHING"):
            rs = [r for r in ds.routings if r.product_id == o.product_id and stage.get(r.machine_id) == st]
            if rs:
                need += min(qty / (r.rate_units_per_hour * (1 - r.scrap_rate)) for r in rs)
        window = o.due_hour + scenario.deadline_shift_hours - o.release_hour
        if need > window + 1e-9:
            out.append(_issue("WARNING", "WINDOW_TOO_SHORT",
                              f"order {o.id}: needs >= {need:.2f} h but window is {window:.2f} h (cannot be on time)"))
    return out


def material_sufficiency(ds: FactoryDataset, scenario) -> list[dict[str, Any]]:  # noqa: ANN001
    req: dict[str, float] = {}
    stage = {m.id: m.stage for m in ds.machines}
    for o in ds.orders:
        p = ds.product(o.product_id)
        rs = [r for r in ds.routings if r.product_id == o.product_id and stage.get(r.machine_id) == "FORMING"]
        if not rs:
            continue
        best_scrap = min(r.scrap_rate for r in rs)
        kg = o.quantity_units * scenario.demand_multiplier * p.unit_mass_g / 1000 / (1 - best_scrap)
        req[p.resin_id] = req.get(p.resin_id, 0) + kg * (1 - p.masterbatch_ratio)
        if p.masterbatch_id:
            req[p.masterbatch_id] = req.get(p.masterbatch_id, 0) + kg * p.masterbatch_ratio
    rows = []
    for m in ds.materials:
        total = m.initial_stock_kg + sum(d.quantity_kg for d in ds.deliveries
                                         if d.material_id == m.id and d.arrival_hour <= ds.info.horizon_hours)
        need = req.get(m.id, 0.0)
        rows.append({"material": m.id, "min_required_kg": round(need, 2), "available_in_horizon_kg": round(total, 2),
                     "coverage_pct": round(total / need * 100, 1) if need else None, "sufficient": total >= need})
    return rows


class DataQualityAgent(Agent):
    name = "Data Quality Agent"
    role = "Checks integrity, coverage, plausibility and pre-feasibility of factory data."

    def run(self, state: MissionState) -> AgentOutcome:
        ds: FactoryDataset = state.dataset
        sc = state.config.scenario
        records = self.tool("inspect_record_schemas", {"timeout_s": 30},
                            lambda: run_isolated("inspect_record_schemas", ds.model_dump(mode="json"), 30))
        issues: list[dict[str, Any]] = []
        issues += self.tool("check_referential_integrity", {}, lambda: referential_integrity(ds),
                            lambda r: {"issues": r})
        issues += self.tool("check_routing_coverage", {}, lambda: routing_coverage(ds), lambda r: {"issues": r})
        issues += self.tool("check_tariff_coverage", {"periods": len(ds.tariff)}, lambda: tariff_coverage(ds),
                            lambda r: {"issues": r})
        issues += self.tool("check_physical_plausibility", {}, lambda: plausibility(ds), lambda r: {"issues": r})
        issues += self.tool("check_order_time_windows", sc.model_dump(), lambda: order_windows(ds, sc),
                            lambda r: {"issues": r})
        # Material calculations dereference products and machines. Stop here when
        # the input graph is broken so the agent reports the actual data errors.
        if any(i["severity"] == "CRITICAL" for i in issues):
            state.facts["data_quality"] = {"issues": issues, "materials": [], "records": records}
            crit = [i for i in issues if i["severity"] == "CRITICAL"]
            warn = [i for i in issues if i["severity"] == "WARNING"]
            return AgentOutcome(status=AgentStatus.BLOCKED,
                                summary=f"{len(crit)} critical data issue(s); optimization blocked.",
                                output={"issues": issues, "blocking_errors": crit, "warning_details": warn,
                                        "materials": [], "records": records, "critical": len(crit),
                                        "warnings": len(warn), "score_method": "max(0, 100 - 25*critical - 5*warnings)",
                                        "quality_score": max(0, 100 - 25 * len(crit) - 5 * len(warn))})
        mats = self.tool("check_material_sufficiency", sc.model_dump(), lambda: material_sufficiency(ds, sc),
                         lambda r: {"materials": r})
        for row in mats:
            if not row["sufficient"]:
                issues.append(_issue("WARNING", "MATERIAL_SHORTAGE",
                                     f"{row['material']}: {row['min_required_kg']} kg required, "
                                     f"{row['available_in_horizon_kg']} kg available in horizon"))
        if not ds.info.co2e_enabled and not (ds.info.country_code and external_tools.enabled()):
            issues.append(_issue("INFO", "NO_EMISSION_FACTOR",
                                 "No documented grid emission factor configured: CO2e will not be reported."))
        if ds.info.is_synthetic:
            issues.append(_issue("INFO", "SYNTHETIC_DATA", ds.info.data_notice))
        crit = [i for i in issues if i["severity"] == "CRITICAL"]
        warn = [i for i in issues if i["severity"] == "WARNING"]
        state.facts["data_quality"] = {"issues": issues, "materials": mats, "records": records}
        score = max(0, 100 - 25 * len(crit) - 5 * len(warn))
        out = {"issues": issues, "blocking_errors": crit, "warning_details": warn,
               "materials": mats, "records": records, "critical": len(crit), "warnings": len(warn),
               "score_method": "max(0, 100 - 25*critical - 5*warnings)",
               "quality_score": score}
        if crit:
            return AgentOutcome(status=AgentStatus.BLOCKED,
                                summary=f"{len(crit)} critical data issue(s); optimization blocked.", output=out)
        status = AgentStatus.WARNING if warn else AgentStatus.COMPLETED
        return AgentOutcome(status=status, output=out,
                            summary=f"Data usable: 0 critical, {len(warn)} warning(s), quality score {score}/100.")
