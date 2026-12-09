"""6. Independent Validation Agent: re-verifies constraints, KPIs, objective and status claims."""
from __future__ import annotations

from typing import Any

from optimization.objective import objective_from_schedule
from optimization.validator import validate

from .base import Agent, AgentOutcome, AgentStatus, MissionState


def independent_energy(problem, assignment) -> float:  # noqa: ANN001
    """kWh recomputed straight from routing table rates (no evaluator code)."""
    total = 0.0
    ds = problem.dataset
    for op in problem.operations:
        if op.id not in assignment:
            continue
        mid, _ = assignment[op.id]
        r = next(x for x in ds.routings if x.product_id == op.product_id and x.machine_id == mid)
        hours = op.quantity / (r.rate_units_per_hour * (1 - r.scrap_rate))
        slots = -(-round(hours * 60 * 1e6) // round(problem.slot_minutes * 1e6))
        total += r.run_kw * slots * problem.slot_minutes / 60
    return total


def status_claim_check(solver: dict[str, Any]) -> dict[str, Any]:
    st = solver["status"]
    ok = True
    note = ""
    if st == "OPTIMAL" and solver["objective_value"] != solver["best_bound"]:
        ok, note = False, "OPTIMAL claimed but objective != bound"
    elif st == "FEASIBLE":
        note = f"FEASIBLE: proven gap to lower bound {solver['gap_pct']}% (not proven optimal)"
    elif st == "OPTIMAL":
        note = "objective equals proven bound"
    return {"status": st, "consistent": ok, "note": note}


def validate_plan(state_problem, plan: dict[str, Any], solver: dict[str, Any] | None,
                  weights) -> dict[str, Any]:  # noqa: ANN001
    v = validate(state_problem, plan["assignment"])
    e_rep = plan["kpis"]["process_kwh"]
    try:
        e_ind = independent_energy(state_problem, plan["assignment"])
        energy_ok = abs(e_ind - e_rep) < 0.01
        energy_error = f"independent {e_ind:.3f} kWh vs reported {e_rep:.3f} kWh"
    except (StopIteration, KeyError, TypeError, ValueError) as exc:
        energy_ok = False
        energy_error = f"Cannot independently recompute energy for this assignment: {type(exc).__name__}"
    v["checks"].append({"id": "C10", "name": "Process kWh independently recomputed from routing table",
                        "passed": energy_ok, "checked": 1,
                        "violations": [] if energy_ok else [energy_error],
                        "violation_count": 0 if energy_ok else 1})
    if solver is not None:
        rec = objective_from_schedule(state_problem, plan["schedule"], weights)
        ok = rec["total"] == solver["objective_value"]
        v["checks"].append({"id": "C11", "name": "Solver objective reproduced from schedule",
                            "passed": ok, "checked": 1, "violation_count": 0 if ok else 1,
                            "violations": [] if ok else [f"solver {solver['objective_value']} vs recomputed {rec['total']}"],
                            "detail": rec})
        sc = status_claim_check(solver)
        v["checks"].append({"id": "C12", "name": "Solver status claim consistent with bound", "passed": sc["consistent"],
                            "checked": 1, "violation_count": 0 if sc["consistent"] else 1,
                            "violations": [] if sc["consistent"] else [sc["note"]], "detail": sc})
    v["passed"] = all(c["passed"] for c in v["checks"])
    v["summary"] = f"{sum(c['passed'] for c in v['checks'])}/{len(v['checks'])} checks passed"
    return v


class ValidationAgent(Agent):
    name = "Independent Validation Agent"
    role = "Independently re-verifies every hard constraint, KPI and solver claim."

    def run(self, state: MissionState) -> AgentOutcome:
        p = state.problem
        out: dict[str, Any] = {}
        if state.baseline_eval:
            vb = self.tool("validate_baseline_plan", {"ops": len(state.baseline_eval["assignment"])},
                           lambda: validate_plan(p, state.baseline_eval, None, state.config.weights),
                           lambda r: {"passed": r["passed"], "summary": r["summary"]})
            state.baseline_eval["validation"] = vb
            out["baseline"] = {"passed": vb["passed"], "summary": vb["summary"]}
        vo = self.tool("validate_optimized_plan", {"ops": len(state.optimized["assignment"])},
                       lambda: validate_plan(p, state.optimized, state.solver, state.config.weights),
                       lambda r: {"passed": r["passed"], "summary": r["summary"],
                                  "failed": [c["id"] for c in r["checks"] if not c["passed"]]})
        state.optimized["validation"] = vo
        out["optimized"] = {"passed": vo["passed"], "summary": vo["summary"], "checks": vo["checks"]}
        if not vo["passed"]:
            failed = [c["name"] for c in vo["checks"] if not c["passed"]]
            return AgentOutcome(status=AgentStatus.BLOCKED, output=out,
                                summary=f"Optimized plan FAILED independent validation: {'; '.join(failed)}")
        return AgentOutcome(status=AgentStatus.COMPLETED, output=out,
                            summary=f"Optimized plan independently verified: {vo['summary']}.")
