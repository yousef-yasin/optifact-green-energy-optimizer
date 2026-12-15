"""1. Factory Intelligence Agent: builds the digital model view and capacity picture."""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from core.domain import FactoryDataset

from . import external_tools
from .base import Agent, AgentOutcome, AgentStatus, MissionState


def factory_model(ds: FactoryDataset) -> dict[str, Any]:
    stages: dict[str, list[str]] = defaultdict(list)
    for m in ds.machines:
        stages[m.stage].append(m.id)
    return {
        "factory": ds.info.name, "synthetic": ds.info.is_synthetic,
        "machines": len(ds.machines), "products": len(ds.products), "orders": len(ds.orders),
        "materials": len(ds.materials), "stages": dict(stages),
        "horizon_hours": ds.info.horizon_hours, "slot_minutes": ds.info.slot_minutes,
        "total_units_ordered": sum(o.quantity_units for o in ds.orders),
    }


def capacity_load(ds: FactoryDataset, demand_multiplier: float = 1.0) -> dict[str, Any]:
    """Required vs available machine-hours per machine group (fastest eligible route)."""
    horizon = ds.info.horizon_hours
    intervals = defaultdict(list)
    for d in ds.downtimes:
        start, end = max(0.0, d.start_hour), min(d.end_hour, horizon)
        if start < end:
            intervals[d.machine_id].append((start, end))
    down = defaultdict(float)
    for machine, windows in intervals.items():
        end = 0.0
        for start, stop in sorted(windows):
            down[machine] += max(0.0, stop - max(start, end))
            end = max(end, stop)
    avail = {m.id: horizon - down[m.id] for m in ds.machines}
    groups: dict[tuple[str, ...], float] = defaultdict(float)
    single_source = []
    machine_by_id = {m.id: m for m in ds.machines}
    for o in ds.orders:
        qty = o.quantity_units * demand_multiplier
        for stage in ("FORMING", "FINISHING"):
            routes = [r for r in ds.routings if r.product_id == o.product_id
                      and r.machine_id in machine_by_id and machine_by_id[r.machine_id].stage == stage]
            if not routes:
                continue
            best_h = min(qty / (r.rate_units_per_hour * (1 - r.scrap_rate)) for r in routes)
            key = tuple(sorted(r.machine_id for r in routes))
            groups[key] += best_h
            if len(routes) == 1 and stage == "FORMING":
                single_source.append({"order": o.id, "machine": routes[0].machine_id})
    rows = []
    for key, req in groups.items():
        cap = sum(avail[m] for m in key)
        rows.append({"machines": list(key), "required_hours": round(req, 2), "available_hours": round(cap, 2),
                     "load_pct": round(req / cap * 100, 1) if cap else None})
    rows.sort(key=lambda r: -(r["load_pct"] or 0))
    return {"machine_available_hours": {k: round(v, 2) for k, v in avail.items()},
            "group_load": rows, "bottleneck": rows[0] if rows else None, "single_source_routes": single_source}


class FactoryIntelligenceAgent(Agent):
    name = "Factory Intelligence Agent"
    role = "Builds the factory digital model, capacity picture and bottlenecks."

    def run(self, state: MissionState) -> AgentOutcome:
        ds: FactoryDataset = state.dataset
        model = self.tool("load_factory_model", {"dataset_id": ds.info.id}, lambda: factory_model(ds))
        load = self.tool("compute_capacity_load",
                         {"demand_multiplier": state.config.scenario.demand_multiplier},
                         lambda: capacity_load(ds, state.config.scenario.demand_multiplier))
        weather, weather_note = None, None
        if external_tools.enabled() and ds.info.latitude is not None and ds.info.longitude is not None:
            try:
                weather = self.tool("fetch_site_weather", {"latitude": ds.info.latitude, "longitude": ds.info.longitude,
                                    "from": ds.info.horizon_start.isoformat(), "hours": ds.info.horizon_hours},
                                    lambda: external_tools.site_weather(ds.info))
                state.facts["weather"] = weather
            except external_tools.ExternalToolError as exc:
                weather_note = f"Weather is not available: {exc}."
        state.facts["factory"] = model
        state.facts["capacity"] = load
        b = load["bottleneck"]
        over = [r for r in load["group_load"] if r["load_pct"] and r["load_pct"] > 100]
        summary = f"{model['machines']} machines, {model['orders']} orders, {model['products']} products. "
        summary += (f"Most loaded group {'/'.join(b['machines'])} at {b['load_pct']}% of available hours."
                    if b else "No usable routing groups found; data quality checks will assess the dataset.")
        status = AgentStatus.COMPLETED
        if over:
            status = AgentStatus.WARNING
            summary += f" {len(over)} machine group(s) exceed 100% load: plan is likely infeasible."
        if weather:
            summary += (f" {weather['service']} {weather['kind']}: {weather['min_temperature_c']} to "
                        f"{weather['max_temperature_c']} °C over the horizon.")
        elif weather_note:
            status = AgentStatus.WARNING
            summary += f" {weather_note}"
        return AgentOutcome(status=status, summary=summary, output={"model": model, "capacity": load,
                                                                     "weather": weather, "weather_note": weather_note})
