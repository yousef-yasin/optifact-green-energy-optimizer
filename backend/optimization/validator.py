"""Independent constraint validator.

Re-checks a plan using ONLY the raw dataset-derived problem and the decision
(operation -> machine, start). It recomputes durations, changeovers, machine
occupancy, downtime collisions, precedence, deadlines and material inventory
itself, and does not trust any value reported by the solver or the evaluator.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from core.problem import Problem

from .evaluator import Assignment


def _overlap(a0: int, a1: int, b0: int, b1: int) -> bool:
    return a0 < b1 and b0 < a1


def validate(problem: Problem, assignment: Assignment) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    sh = problem.slot_hours

    def check(cid: str, name: str, violations: list[str], checked: int) -> None:
        checks.append({"id": cid, "name": name, "passed": not violations, "checked": checked,
                       "violations": violations[:50], "violation_count": len(violations)})

    # 1. completeness
    missing = [op.id for op in problem.operations if op.id not in assignment]
    unknown = [k for k in assignment if k not in {o.id for o in problem.operations}]
    check("C1", "Every operation scheduled exactly once",
          [f"{m} not scheduled" for m in missing] + [f"{u} is not a known operation" for u in unknown],
          len(problem.operations))

    # 2. eligibility + recompute intervals from routing table
    intervals: dict[str, tuple[str, int, int]] = {}
    elig_v: list[str] = []
    for op in problem.operations:
        if op.id not in assignment:
            continue
        mid, start = assignment[op.id]
        routing = next((r for r in problem.dataset.routings
                        if r.product_id == op.product_id and r.machine_id == mid), None)
        if routing is None or problem.machine_stage.get(mid) != op.stage:
            elig_v.append(f"{op.id}: machine {mid} not eligible for {op.product_id} ({op.stage})")
            continue
        eff = routing.rate_units_per_hour * (1 - routing.scrap_rate)
        hours = op.quantity / eff
        dur = max(1, -(-int(round(hours * 60 * 1e6)) // int(problem.slot_minutes * 1e6)))
        intervals[op.id] = (mid, int(start), int(start) + dur)
    check("C2", "Machine eligibility (routing exists, correct stage)", elig_v, len(assignment))

    # 3. time window: release & horizon
    tw: list[str] = []
    for op in problem.operations:
        if op.id in intervals:
            _, s, e = intervals[op.id]
            if s < op.release:
                tw.append(f"{op.id} starts at h{s*sh:.2f} before release h{op.release*sh:.2f}")
            if s < 0 or e > problem.horizon:
                tw.append(f"{op.id} outside planning horizon")
    check("C3", "Release times and planning horizon", tw, len(intervals))

    # 4. delivery deadlines
    dl: list[str] = []
    for op in problem.operations:
        if op.stage == "FINISHING" and op.id in intervals:
            e = intervals[op.id][2]
            if e > op.due:
                dl.append(f"{op.order_id} finishes h{e*sh:.2f} after due h{op.due*sh:.2f}")
    check("C4", "Delivery deadlines met", dl, sum(1 for o in problem.operations if o.stage == "FINISHING"))

    # 5. precedence forming -> finishing (+ transfer lag)
    pr: list[str] = []
    for op in problem.operations:
        if op.predecessor and op.id in intervals and op.predecessor in intervals:
            if intervals[op.id][1] < intervals[op.predecessor][2] + problem.lag:
                pr.append(f"{op.id} starts before {op.predecessor} ends + transfer lag")
    check("C5", "Forming -> finishing precedence incl. transfer lag", pr,
          sum(1 for o in problem.operations if o.predecessor))

    # 6. machine non-overlap incl. sequence-dependent changeovers
    per_machine: dict[str, list[tuple[int, int, str, str]]] = defaultdict(list)
    for op in problem.operations:
        if op.id in intervals:
            mid, s, e = intervals[op.id]
            per_machine[mid].append((s, e, op.id, op.product_id))
    ov: list[str] = []
    busy: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    for mid, items in per_machine.items():
        items.sort()
        forming = problem.machine_stage[mid] == "FORMING"
        prev_end, prev_prod, prev_id = 0, problem.initial_product.get(mid) if forming else None, "initial state"
        for s, e, oid, pid in items:
            setup = 0
            if forming and prev_prod is not None and prev_prod != pid:
                key = (prev_prod, pid)
                minutes = next((c.minutes for c in problem.dataset.changeovers
                                if (c.from_product_id, c.to_product_id) == key), 0)
                setup = -(-minutes // problem.slot_minutes)
            if s - setup < prev_end:
                ov.append(f"{mid}: {oid} (start h{s*sh:.2f}, changeover {setup*problem.slot_minutes} min) "
                          f"conflicts with {prev_id} ending h{prev_end*sh:.2f}")
            busy[mid].append((s, e, oid))
            if setup:
                busy[mid].append((s - setup, s, f"changeover before {oid}"))
            prev_end, prev_prod, prev_id = e, pid, oid
    check("C6", "No overlapping jobs / changeovers on any machine", ov, len(intervals))

    # 7. maintenance & staffing windows
    dt: list[str] = []
    for d in problem.dataset.downtimes:
        a = int(d.start_hour * 60 // problem.slot_minutes)
        b = -(-int(round(d.end_hour * 60)) // problem.slot_minutes)
        for s, e, what in busy.get(d.machine_id, []):
            if _overlap(s, e, a, b):
                dt.append(f"{d.machine_id}: {what} overlaps {d.kind.lower()} window h{d.start_hour}-h{d.end_hour}")
    check("C7", "Maintenance windows and unstaffed periods respected", dt, len(problem.dataset.downtimes))

    # 8. material inventory (consumption drawn at forming start, incl. scrap)
    mt: list[str] = []
    if problem.scenario.enforce_material_constraints:
        cons: dict[str, list[tuple[int, float]]] = defaultdict(list)
        for op in problem.operations:
            if op.stage != "FORMING" or op.id not in intervals:
                continue
            mid, s, _ = intervals[op.id]
            prod = problem.dataset.product(op.product_id)
            routing = next(r for r in problem.dataset.routings
                           if r.product_id == op.product_id and r.machine_id == mid)
            input_kg = op.quantity * prod.unit_mass_g / 1000 / (1 - routing.scrap_rate)
            cons[prod.resin_id].append((s, input_kg * (1 - prod.masterbatch_ratio)))
            if prod.masterbatch_id and prod.masterbatch_ratio > 0:
                cons[prod.masterbatch_id].append((s, input_kg * prod.masterbatch_ratio))
        for mat in problem.dataset.materials:
            deliveries = sorted((d.arrival_hour, d.quantity_kg) for d in problem.dataset.deliveries
                                if d.material_id == mat.id)
            for s, _ in sorted(cons.get(mat.id, [])):
                t_h = s * sh
                avail = mat.initial_stock_kg + sum(q for (ah, q) in deliveries if ah <= t_h + 1e-9)
                used = sum(q for (s2, q) in cons[mat.id] if s2 <= s)
                if used > avail + 1e-6:
                    mt.append(f"{mat.id}: {used:.1f} kg needed by h{t_h:.2f} but only {avail:.1f} kg available")
                    break
    check("C8", "Material inventory and delivery timing", mt, len(problem.dataset.materials))

    # 9. quantity conservation between stages
    qv: list[str] = []
    for op in problem.operations:
        if op.predecessor:
            if problem.op(op.predecessor).quantity != op.quantity:
                qv.append(f"{op.order_id}: forming and finishing quantities differ")
    check("C9", "Order quantities fully produced through both stages", qv,
          sum(1 for o in problem.operations if o.predecessor))

    passed = all(c["passed"] for c in checks)
    return {"passed": passed, "checks": checks,
            "summary": f"{sum(c['passed'] for c in checks)}/{len(checks)} constraint families satisfied"}
