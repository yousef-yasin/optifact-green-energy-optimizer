"""Integer objective coefficients shared by the CP-SAT model and the reconciliation check.

All terms are expressed in fils-equivalent (1 JOD = 1000 fils) so they can be added:

  cost term       w_cost  * 1000 * electricity cost of the operation at its start time [JOD]
  peak term       w_peak  * PEAK_PENALTY_FILS_PER_KWH * kWh consumed in PEAK slots
  energy term     w_energy* ENERGY_SHADOW_FILS_PER_KWH * kWh (machine- and changeover-dependent)
  waste term      w_waste * 1000 * waste kg * resin price [JOD/kg]

Changeover electricity cost in the objective uses the horizon-average tariff (its
exact timing depends on the predecessor); the reported KPIs always use the exact
slot-by-slot tariff.
"""
from __future__ import annotations

from typing import Any

from core.domain import Weights
from core.problem import OpOption, Operation, Problem

ENERGY_SHADOW_FILS_PER_KWH = 100  # 0.100 JOD per kWh avoided (shadow value of energy itself)
PEAK_PENALTY_FILS_PER_KWH = 50  # 0.050 JOD per kWh drawn in peak periods (grid-stress penalty)


def start_cost_table(problem: Problem, opt: OpOption, w: Weights) -> list[int]:
    """Coefficient for starting this option at slot t (t = 0..H-1)."""
    H = problem.horizon
    e_slot = opt.run_kw * problem.slot_hours
    price = problem.price
    peak = [1 if b == "PEAK" else 0 for b in problem.band]
    # prefix sums for O(1) window evaluation
    pp = [0.0]
    pk = [0]
    for s in range(H):
        pp.append(pp[-1] + price[s])
        pk.append(pk[-1] + peak[s])
    table = []
    for t in range(H):
        end = min(H, t + opt.duration)
        cost_jod = e_slot * (pp[end] - pp[t])
        peak_kwh = e_slot * (pk[end] - pk[t])
        table.append(int(round(w.cost * 1000 * cost_jod + w.peak * PEAK_PENALTY_FILS_PER_KWH * peak_kwh)))
    return table


def option_constant(problem: Problem, op: Operation, opt: OpOption, w: Weights) -> int:
    resin_price = problem.dataset.material(problem.dataset.product(op.product_id).resin_id).cost_jod_per_kg
    return int(round(w.energy * ENERGY_SHADOW_FILS_PER_KWH * opt.kwh + w.waste * 1000 * opt.scrap_kg * resin_price))


def avg_price(problem: Problem) -> float:
    return sum(problem.price) / len(problem.price)


def arc_cost(problem: Problem, machine_id: str, a: str | None, b: str, w: Weights) -> int:
    if a is None or a == b:
        return 0
    kwh = problem.changeover_kwh(machine_id, a, b)
    purge = problem.changeover_purge(a, b)
    resin_price = problem.dataset.material(problem.dataset.product(b).resin_id).cost_jod_per_kg
    return int(round(w.energy * ENERGY_SHADOW_FILS_PER_KWH * kwh + w.waste * 1000 * purge * resin_price
                     + w.cost * 1000 * kwh * avg_price(problem)))


def objective_from_schedule(problem: Problem, schedule: dict[str, Any], w: Weights) -> dict[str, int]:
    """Recompute the solver objective from a derived schedule (for reconciliation)."""
    start_terms = 0
    const_terms = 0
    for r in schedule["operations"]:
        op = problem.op(r["op_id"])
        opt = op.option(r["machine_id"])
        start_terms += start_cost_table(problem, opt, w)[r["start"]]
        const_terms += option_constant(problem, op, opt, w)
    arc_terms = 0
    for c in schedule["changeovers"]:
        arc_terms += arc_cost(problem, c["machine_id"], c["from_product_id"], c["to_product_id"], w)
    return {"timing_terms": start_terms, "machine_terms": const_terms, "changeover_terms": arc_terms,
            "total": start_terms + const_terms + arc_terms}
