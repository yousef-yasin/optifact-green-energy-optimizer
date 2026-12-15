"""3. Energy Intelligence Agent: tariff structure, machine energy profiles, theoretical bounds."""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from core.domain import FactoryDataset

from . import external_tools
from .base import Agent, AgentOutcome, AgentStatus, MissionState


def tariff_profile(ds: FactoryDataset) -> dict[str, Any]:
    hours = defaultdict(float)
    price = {}
    for p in ds.tariff:
        hours[p.band] += p.end_hour - p.start_hour
        price[p.band] = p.price_jod_per_kwh
    lo, hi = min(p.price_jod_per_kwh for p in ds.tariff), max(p.price_jod_per_kwh for p in ds.tariff)
    return {"band_hours_per_day": dict(hours), "price_jod_per_kwh": price,
            "peak_to_offpeak_ratio": round(hi / lo, 3), "notice": ds.info.tariff_notice,
            "periods": [p.model_dump() for p in ds.tariff]}


def machine_energy_ranking(ds: FactoryDataset) -> dict[str, Any]:
    stage = {m.id: m.stage for m in ds.machines}
    rows = []
    for pid in sorted({r.product_id for r in ds.routings}):
        rs = [r for r in ds.routings if r.product_id == pid and stage[r.machine_id] == "FORMING"]
        if not rs:
            continue
        opts = []
        for r in rs:
            kwh_1000 = r.run_kw / (r.rate_units_per_hour * (1 - r.scrap_rate)) * 1000
            opts.append({"machine": r.machine_id, "kwh_per_1000_units": round(kwh_1000, 3),
                         "scrap_pct": round(r.scrap_rate * 100, 2)})
        opts.sort(key=lambda o: o["kwh_per_1000_units"])
        spread = (opts[-1]["kwh_per_1000_units"] / opts[0]["kwh_per_1000_units"] - 1) * 100 if len(opts) > 1 else 0
        rows.append({"product": pid, "options": opts, "best_machine": opts[0]["machine"],
                     "spread_pct": round(spread, 1)})
    return {"products": rows}


def energy_bounds(ds: FactoryDataset, demand_multiplier: float) -> dict[str, Any]:
    """Capacity-ignoring lower bound on process kWh and on electricity cost (all off-peak)."""
    min_kwh = 0.0
    for o in ds.orders:
        qty = o.quantity_units * demand_multiplier
        for st in ("FORMING", "FINISHING"):
            rs = [r for r in ds.routings if r.product_id == o.product_id and ds.machine(r.machine_id).stage == st]
            if rs:
                min_kwh += min(r.run_kw * qty / (r.rate_units_per_hour * (1 - r.scrap_rate)) for r in rs)
    lo = min(p.price_jod_per_kwh for p in ds.tariff)
    return {"process_kwh_lower_bound": round(min_kwh, 1), "cost_lower_bound_jod": round(min_kwh * lo, 2),
            "note": "Bounds ignore capacity, deadlines and changeovers; real plans cannot beat them."}


def offpeak_capacity(ds: FactoryDataset) -> dict[str, Any]:
    H = ds.info.horizon_hours
    start = (ds.info.horizon_start.hour + ds.info.horizon_start.minute / 60
             + ds.info.horizon_start.second / 3600)
    out = {}
    for m in ds.machines:
        boundaries = {0.0, float(H)}
        for day in range(-1, int((start + H) // 24) + 1):
            for period in ds.tariff:
                for clock in (period.start_hour, period.end_hour):
                    t = day * 24 + clock - start
                    if 0 < t < H:
                        boundaries.add(t)
        for d in ds.downtimes:
            if d.machine_id == m.id:
                boundaries.update(t for t in (d.start_hour, d.end_hour) if 0 < t < H)
        points = sorted(boundaries)
        free_off = 0.0
        for a, b in zip(points, points[1:]):
            mid = (a + b) / 2
            clock = (start + mid) % 24
            band = next(p.band for p in ds.tariff if p.start_hour <= clock < p.end_hour)
            down = any(d.machine_id == m.id and d.start_hour <= mid < d.end_hour for d in ds.downtimes)
            if band == "OFF_PEAK" and not down:
                free_off += b - a
        out[m.id] = round(free_off, 6)
    return {"available_off_peak_hours": out}


class EnergyIntelligenceAgent(Agent):
    name = "Energy Intelligence Agent"
    role = "Analyses tariffs, machine energy profiles and achievable energy bounds."

    def run(self, state: MissionState) -> AgentOutcome:
        ds: FactoryDataset = state.dataset
        tariff = self.tool("analyse_tariff_structure", {"periods": len(ds.tariff)}, lambda: tariff_profile(ds))
        rank = self.tool("rank_machine_energy_profiles", {}, lambda: machine_energy_ranking(ds))
        offp = self.tool("compute_off_peak_capacity", {}, lambda: offpeak_capacity(ds))
        bounds = self.tool("compute_energy_lower_bounds",
                           {"demand_multiplier": state.config.scenario.demand_multiplier},
                           lambda: energy_bounds(ds, state.config.scenario.demand_multiplier))
        carbon, carbon_note = None, None
        if external_tools.enabled() and ds.info.country_code and not ds.info.co2e_enabled:
            try:
                carbon = self.tool("fetch_grid_carbon_intensity", {"country_code": ds.info.country_code},
                                   lambda: external_tools.grid_carbon_intensity(ds.info.country_code))
                # This mission's copy only: every later agent computes CO2e with it; the stored data set is unchanged.
                ds.info.grid_emission_factor_kg_per_kwh = carbon["factor_kg_per_kwh"]
                ds.info.emission_factor_source = carbon["source"]
            except external_tools.ExternalToolError as exc:
                carbon_note = f"The grid emission factor could not be fetched: {exc}."
        emis = self.tool("check_emission_factor", {},
                         lambda: {"co2e_enabled": ds.info.co2e_enabled,
                                  "factor_kg_per_kwh": ds.info.grid_emission_factor_kg_per_kwh,
                                  "source": ds.info.emission_factor_source})
        state.facts["energy"] = {"tariff": tariff, "ranking": rank, "bounds": bounds, "emission": emis,
                                 "off_peak": offp, "carbon_intensity": carbon}
        best_spread = max((r["spread_pct"] for r in rank["products"]), default=0)
        summary = (f"Highest tariff is {tariff['peak_to_offpeak_ratio']}x the lowest. Machine choice changes specific "
                   f"energy by up to {best_spread}% per product. Process-energy lower bound "
                   f"{bounds['process_kwh_lower_bound']} kWh. CO2e "
                   f"{'enabled' if emis['co2e_enabled'] else 'disabled (no documented factor)'}.")
        if carbon:
            summary += f" Grid factor {carbon['factor_kg_per_kwh']} kg CO2e/kWh ({carbon['country']} {carbon['year']}) from {carbon['service']}."
        if carbon_note:
            summary += f" {carbon_note}"
        return AgentOutcome(status=AgentStatus.WARNING if carbon_note else AgentStatus.COMPLETED, summary=summary,
                            output=state.facts["energy"])
