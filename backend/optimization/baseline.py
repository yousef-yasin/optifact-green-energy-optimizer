"""Baseline plan: conventional Earliest-Due-Date dispatching.

This is the reference a planner would typically produce without OPTIFACT:
orders are released in due-date order, each operation goes to the eligible
machine that finishes it earliest, as soon as possible. The heuristic respects
the hard shop-floor rules (maintenance, staffing, changeovers, materials,
precedence) but ignores electricity tariffs, machine energy efficiency and
waste. It is a SIMULATED reference, not historical factory data.
"""
from __future__ import annotations

from typing import Any

from core.problem import Problem

from .evaluator import Assignment


def _free(problem: Problem, mid: str, a: int, b: int) -> bool:
    return all(not (a < de and ds < b) for ds, de, _ in problem.downtime[mid])


def _material_ok(problem: Problem, ledger: dict[str, list[tuple[int, float]]],
                 start: int, needs: dict[str, float]) -> bool:
    if not problem.scenario.enforce_material_constraints:
        return True
    for mat, q in needs.items():
        events = sorted(ledger.get(mat, []) + [(start, q)])
        for s, _ in events:
            used = sum(x for (t, x) in events if t <= s)
            avail = next(a for (T, a) in problem.material_avail[mat] if s < T or T == problem.horizon)
            if used > avail + 1e-6:
                return False
    return True


def edd_baseline(problem: Problem) -> dict[str, Any]:
    H = problem.horizon
    free_at: dict[str, int] = {m: 0 for m in problem.machine_stage}
    last_prod: dict[str, str | None] = dict(problem.initial_product)
    ledger: dict[str, list[tuple[int, float]]] = {}
    assignment: Assignment = {}
    unscheduled: list[str] = []

    orders = sorted({op.order_id for op in problem.operations},
                    key=lambda oid: (problem.op(f"{oid}/FIN").due, problem.op(f"{oid}/FORM").release, oid))
    for oid in orders:
        for op_id in (f"{oid}/FORM", f"{oid}/FIN"):
            op = problem.op(op_id)
            earliest = op.release
            if op.predecessor:
                if op.predecessor not in assignment:
                    unscheduled.append(op_id)
                    continue
                pm, ps = assignment[op.predecessor]
                earliest = max(earliest, ps + problem.op(op.predecessor).option(pm).duration + problem.lag)
            best: tuple[int, str, int] | None = None
            for opt in op.options:
                mid = opt.machine_id
                setup = problem.setup(last_prod[mid], op.product_id) if op.stage == "FORMING" else 0
                t = max(earliest, free_at[mid] + setup)
                while t + opt.duration <= H:
                    if (_free(problem, mid, t, t + opt.duration) and _free(problem, mid, t - setup, t)
                            and _material_ok(problem, ledger, t, opt.material_kg)):
                        break
                    t += 1
                else:
                    continue
                cand = (t + opt.duration, mid, t)
                if best is None or cand < best:
                    best = cand
            if best is None:
                unscheduled.append(op_id)
                continue
            end, mid, t = best
            assignment[op_id] = (mid, t)
            free_at[mid] = end
            if op.stage == "FORMING":
                last_prod[mid] = op.product_id
                for mat, q in op.option(mid).material_kg.items():
                    ledger.setdefault(mat, []).append((t, q))
    return {"assignment": assignment, "unscheduled": unscheduled,
            "method": "Earliest-Due-Date dispatching, earliest-finish machine choice, ASAP start "
                      "(tariff-, energy- and waste-agnostic)"}
