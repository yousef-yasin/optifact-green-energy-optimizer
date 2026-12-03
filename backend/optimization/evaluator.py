"""Deterministic schedule evaluation: derive changeovers and compute every KPI.

Input is only the plan decision (operation -> machine, start slot). Solver
internals are never used, so the same function scores the baseline, the
optimized plan and any human-modified plan identically.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from core.problem import Problem

Assignment = dict[str, tuple[str, int]]  # op_id -> (machine_id, start_slot)


def derive_schedule(problem: Problem, assignment: Assignment) -> dict[str, Any]:
    ops_out: list[dict[str, Any]] = []
    by_machine: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for op in problem.operations:
        if op.id not in assignment:
            continue
        mid, start = assignment[op.id]
        opt = op.option(mid)
        if opt is None:
            continue
        rec = {
            "op_id": op.id, "order_id": op.order_id, "product_id": op.product_id, "stage": op.stage,
            "machine_id": mid, "start": int(start), "end": int(start) + opt.duration, "duration": opt.duration,
            "quantity": op.quantity, "run_kw": opt.run_kw, "kwh": opt.kwh, "scrap_kg": opt.scrap_kg,
            "material_kg": opt.material_kg, "due": op.due, "release": op.release,
        }
        ops_out.append(rec)
        by_machine[mid].append(rec)

    changeovers: list[dict[str, Any]] = []
    for mid, recs in by_machine.items():
        recs.sort(key=lambda r: (r["start"], r["op_id"]))
        prev = problem.initial_product.get(mid) if problem.machine_stage[mid] == "FORMING" else None
        for r in recs:
            if problem.machine_stage[mid] == "FORMING":
                setup = problem.setup(prev, r["product_id"])
                if setup > 0:
                    changeovers.append({
                        "machine_id": mid, "from_product_id": prev, "to_product_id": r["product_id"],
                        "before_op_id": r["op_id"], "start": r["start"] - setup, "end": r["start"],
                        "minutes": problem.setup_minutes.get((prev, r["product_id"]), 0),
                        "kwh": problem.changeover_kwh(mid, prev, r["product_id"]),
                        "purge_kg": problem.changeover_purge(prev, r["product_id"]),
                    })
                elif prev is not None and prev != r["product_id"]:
                    # zero-time changeover still purges material if defined
                    pk = problem.changeover_purge(prev, r["product_id"])
                    if pk > 0:
                        changeovers.append({
                            "machine_id": mid, "from_product_id": prev, "to_product_id": r["product_id"],
                            "before_op_id": r["op_id"], "start": r["start"], "end": r["start"], "minutes": 0,
                            "kwh": 0.0, "purge_kg": pk})
                prev = r["product_id"]
    ops_out.sort(key=lambda r: (r["machine_id"], r["start"]))
    changeovers.sort(key=lambda c: (c["machine_id"], c["start"]))
    return {"operations": ops_out, "changeovers": changeovers}


def compute_kpis(problem: Problem, schedule: dict[str, Any]) -> dict[str, Any]:
    H = problem.horizon
    sh = problem.slot_hours
    slot_kwh = [0.0] * H
    machine_kwh: dict[str, float] = defaultdict(float)
    machine_busy: dict[str, int] = defaultdict(int)
    machine_slot_kwh: dict[str, list[float]] = defaultdict(lambda: [0.0] * H)

    def add(mid: str, a: int, b: int, kw: float) -> None:
        for s in range(max(0, a), min(H, b)):
            e = kw * sh
            slot_kwh[s] += e
            machine_slot_kwh[mid][s] += e
        machine_kwh[mid] += kw * sh * max(0, min(H, b) - max(0, a))

    process_kwh = 0.0
    scrap_kg = 0.0
    good_kg = 0.0
    units = 0
    for r in schedule["operations"]:
        add(r["machine_id"], r["start"], r["end"], r["run_kw"])
        machine_busy[r["machine_id"]] += r["duration"]
        process_kwh += r["kwh"]
        scrap_kg += r["scrap_kg"]
        if r["stage"] == "FINISHING":
            units += r["quantity"]
            good_kg += r["quantity"] * problem.dataset.product(r["product_id"]).unit_mass_g / 1000.0

    co_kwh = 0.0
    purge_kg = 0.0
    co_slots = 0
    for c in schedule["changeovers"]:
        kw = problem.dataset.machine(c["machine_id"]).changeover_kw
        add(c["machine_id"], c["start"], c["end"], kw)
        machine_busy[c["machine_id"]] += c["end"] - c["start"]
        co_kwh += c["kwh"]
        purge_kg += c["purge_kg"]
        co_slots += c["end"] - c["start"]

    total_kwh = sum(slot_kwh)
    cost = sum(slot_kwh[s] * problem.price[s] for s in range(H))
    band_kwh = {"PEAK": 0.0, "SHOULDER": 0.0, "OFF_PEAK": 0.0}
    for s in range(H):
        band_kwh[problem.band[s]] += slot_kwh[s]

    # material cost of waste (scrap + purge), valued at the resin price of the product
    waste_kg = scrap_kg + purge_kg
    late = []
    finish_by_order: dict[str, int] = {}
    for r in schedule["operations"]:
        if r["stage"] == "FINISHING":
            finish_by_order[r["order_id"]] = r["end"]
            if r["end"] > r["due"]:
                late.append({"order_id": r["order_id"], "late_hours": (r["end"] - r["due"]) * sh})
    makespan = max((r["end"] for r in schedule["operations"]), default=0)

    # hourly profile
    slots_per_hour = max(1, int(round(1 / sh)))
    hourly = []
    for h in range(0, H, slots_per_hour):
        seg = range(h, min(H, h + slots_per_hour))
        hourly.append({
            "hour": h // slots_per_hour,
            "kwh": round(sum(slot_kwh[s] for s in seg), 3),
            "band": problem.band[h],
            "price": problem.price[h],
            "cost_jod": round(sum(slot_kwh[s] * problem.price[s] for s in seg), 4),
        })
    peak_kw = max((slot_kwh[s] / sh for s in range(H)), default=0.0)

    info = problem.dataset.info
    co2e = None
    if info.co2e_enabled:
        co2e = {"kg": round(total_kwh * float(info.grid_emission_factor_kg_per_kwh), 2),
                "factor_kg_per_kwh": info.grid_emission_factor_kg_per_kwh,
                "source": info.emission_factor_source}

    horizon_h = H * sh
    utilization = {m: round(machine_busy[m] / H * 100.0, 1) for m in problem.machine_stage}
    return {
        "total_kwh": round(total_kwh, 3),
        "process_kwh": round(process_kwh, 3),
        "changeover_kwh": round(co_kwh, 3),
        "electricity_cost_jod": round(cost, 3),
        "avg_price_jod_per_kwh": round(cost / total_kwh, 5) if total_kwh else 0.0,
        "peak_kwh": round(band_kwh["PEAK"], 3),
        "shoulder_kwh": round(band_kwh["SHOULDER"], 3),
        "off_peak_kwh": round(band_kwh["OFF_PEAK"], 3),
        "peak_share_pct": round(band_kwh["PEAK"] / total_kwh * 100.0, 2) if total_kwh else 0.0,
        "max_demand_kw": round(peak_kw, 2),
        "waste_kg": round(waste_kg, 3),
        "scrap_kg": round(scrap_kg, 3),
        "purge_kg": round(purge_kg, 3),
        "good_output_kg": round(good_kg, 3),
        "units_finished": units,
        "material_yield_pct": round(good_kg / (good_kg + waste_kg) * 100.0, 3) if good_kg else 0.0,
        "energy_intensity_kwh_per_kg": round(total_kwh / good_kg, 4) if good_kg else 0.0,
        "energy_intensity_kwh_per_1000_units": round(total_kwh / units * 1000.0, 4) if units else 0.0,
        "changeover_count": sum(1 for c in schedule["changeovers"] if c["end"] > c["start"]),
        "changeover_hours": round(co_slots * sh, 2),
        "makespan_hours": round(makespan * sh, 2),
        "late_orders": late,
        "orders_on_time": sum(1 for o in finish_by_order if all(l["order_id"] != o for l in late)),
        "orders_total": len({op.order_id for op in problem.operations}),
        "machine_kwh": {m: round(machine_kwh[m], 3) for m in problem.machine_stage},
        "machine_utilization_pct": utilization,
        "horizon_hours": horizon_h,
        "co2e": co2e,
        "co2e_status": ("computed with documented factor" if co2e else
                        "not computed: no documented grid emission factor configured"),
        "hourly_profile": hourly,
    }


def evaluate(problem: Problem, assignment: Assignment) -> tuple[dict[str, Any], dict[str, Any]]:
    sched = derive_schedule(problem, assignment)
    return sched, compute_kpis(problem, sched)
