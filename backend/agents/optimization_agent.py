"""5. Optimization Agent: baseline heuristic + CP-SAT solve (+ infeasibility diagnosis)."""
from __future__ import annotations

from optimization.baseline import edd_baseline
from optimization.cpsat_solver import diagnose_infeasibility, solve
from optimization.evaluator import evaluate

from .base import Agent, AgentOutcome, AgentStatus, MissionState


class OptimizationAgent(Agent):
    name = "Optimization Agent"
    role = "Builds the baseline plan and solves the CP-SAT scheduling model."

    def run(self, state: MissionState) -> AgentOutcome:
        p = state.problem
        cfg = state.config
        base = self.tool("run_baseline_edd_heuristic", {}, lambda: edd_baseline(p),
                         lambda r: {"scheduled_ops": len(r["assignment"]), "unscheduled": r["unscheduled"],
                                    "method": r["method"]})
        state.baseline = base
        if not base["unscheduled"]:
            sched, kpis = self.tool("evaluate_baseline_schedule", {}, lambda: evaluate(p, base["assignment"]),
                                    lambda r: {k: r[1][k] for k in ("total_kwh", "electricity_cost_jod",
                                                                    "peak_kwh", "waste_kg")})
            state.baseline_eval = {"assignment": base["assignment"], "schedule": sched, "kpis": kpis}
        hint = base["assignment"] if not base["unscheduled"] else None
        res = self.tool("solve_cpsat_model",
                        {"weights": cfg.weights.model_dump(), "time_limit_s": cfg.time_limit_s,
                         "workers": cfg.workers, "warm_start_from_baseline": bool(hint)},
                        lambda: solve(p, cfg.weights, cfg.time_limit_s, cfg.workers, hint=hint),
                        lambda r: {k: v for k, v in r.items() if k != "assignment"})
        state.solver = res
        out = {k: v for k, v in res.items() if k != "assignment"}
        if not res["has_solution"]:
            diag = self.tool("diagnose_infeasibility", {"method": "assumption core"},
                             lambda: diagnose_infeasibility(p, cfg.weights, min(30.0, cfg.time_limit_s)))
            out["diagnosis"] = diag
            state.facts["diagnosis"] = diag
            what = "proved INFEASIBLE" if res["status"] == "INFEASIBLE" else f"returned {res['status']} (no solution)"
            return AgentOutcome(status=AgentStatus.BLOCKED, output=out,
                                summary=f"CP-SAT {what} in {res['wall_time_s']} s. Conflicting constraints: "
                                        f"{', '.join(diag.get('core') or diag.get('structural_issues') or ['n/a'])}")
        a = {k: tuple(v) for k, v in res["assignment"].items()}
        sched, kpis = self.tool("evaluate_optimized_schedule", {}, lambda: evaluate(p, a),
                                lambda r: {k: r[1][k] for k in ("total_kwh", "electricity_cost_jod",
                                                                "peak_kwh", "waste_kg")})
        state.optimized = {"assignment": a, "schedule": sched, "kpis": kpis}
        return AgentOutcome(status=AgentStatus.COMPLETED, output=out,
                            summary=(f"CP-SAT status {res['status']} in {res['wall_time_s']} s, objective "
                                     f"{res['objective_value']} (bound {res['best_bound']}, gap {res['gap_pct']}%)."))
