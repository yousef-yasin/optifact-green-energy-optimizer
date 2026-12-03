"""4. Production Planning Agent: turns orders into routed operations with time windows."""
from __future__ import annotations

from typing import Any

from core.problem import Problem, build_problem

from .base import Agent, AgentOutcome, AgentStatus, MissionState


def operations_table(p: Problem) -> list[dict[str, Any]]:
    return [{"op": o.id, "stage": o.stage, "qty": o.quantity, "release_h": o.release * p.slot_hours,
             "due_h": o.due * p.slot_hours,
             "options": [{"machine": x.machine_id, "hours": x.duration * p.slot_hours, "kwh": round(x.kwh, 2)}
                         for x in o.options]} for o in p.operations]


def material_plan(p: Problem) -> list[dict[str, Any]]:
    rows = []
    for mat, points in p.material_avail.items():
        lo = hi = 0.0
        for o in p.operations:
            q = [x.material_kg.get(mat, 0.0) for x in o.options if x.material_kg]
            if q:
                lo += min(q)
                hi += max(q)
        rows.append({"material": mat, "requirement_range_kg": [round(lo, 2), round(hi, 2)],
                     "availability_steps": [{"before_h": T * p.slot_hours, "cumulative_kg": a} for T, a in points]})
    return rows


class ProductionPlanningAgent(Agent):
    name = "Production Planning Agent"
    role = "Explodes orders into routed operations, durations, time windows and material needs."

    def run(self, state: MissionState) -> AgentOutcome:
        sc = state.config.scenario
        problem: Problem = self.tool("build_operations", sc.model_dump(), lambda: build_problem(state.dataset, sc),
                                     lambda p: {"operations": len(p.operations),
                                                "machine_options": sum(len(o.options) for o in p.operations),
                                                "horizon_slots": p.horizon, "slot_minutes": p.slot_minutes,
                                                "transfer_lag_slots": p.lag})
        ops = self.tool("tabulate_operations", {}, lambda: operations_table(problem), lambda r: {"operations": r})
        mats = self.tool("plan_material_requirements", {}, lambda: material_plan(problem), lambda r: {"materials": r})
        state.problem = problem
        state.facts["planning"] = {"operations": len(ops), "materials": mats}
        n_opts = sum(len(o.options) for o in problem.operations)
        return AgentOutcome(status=AgentStatus.COMPLETED,
                            summary=(f"{len(problem.operations)} operations ({len(problem.operations)//2} orders x 2 "
                                     f"stages) with {n_opts} machine options on a {problem.horizon}-slot grid "
                                     f"({problem.slot_minutes} min)."),
                            output={"operations": ops, "materials": mats})
