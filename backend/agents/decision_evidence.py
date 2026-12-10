"""Local counterfactual checks, never claims of global or unique solver causation."""
from __future__ import annotations

import time

from optimization.evaluator import evaluate
from optimization.objective import objective_from_schedule
from optimization.validator import validate


def check_alternative(problem, assignment, weights, op_id, machine_id, start):
    """Change exactly one assignment and independently validate the resulting plan."""
    candidate = dict(assignment)
    candidate[op_id] = (machine_id, start)
    result = validate(problem, candidate)
    row = {"op_id": op_id, "machine_id": machine_id, "start_hour": start * problem.slot_hours,
           "scope": "Other operations held fixed; not a global reoptimization.",
           "feasible": result["passed"],
           "blocking_checks": [{"id": c["id"], "name": c["name"], "violations": c["violations"][:3]}
                               for c in result["checks"] if not c["passed"]]}
    if result["passed"]:
        current_schedule, current_kpis = evaluate(problem, assignment)
        schedule, kpis = evaluate(problem, candidate)
        row["objective_delta"] = (objective_from_schedule(problem, schedule, weights)["total"]
                                  - objective_from_schedule(problem, current_schedule, weights)["total"])
        row["metric_deltas"] = {key: round(kpis[key] - current_kpis[key], 4)
                                for key in ("total_kwh", "electricity_cost_jod", "peak_kwh", "waste_kg")}
    return row


def decision_evidence(problem, assignment, weights, baseline=None, budget_s=5):
    """Bounded sample of baseline reversions, machine changes and off-peak shifts."""
    deadline = time.monotonic() + budget_s
    candidates = []
    for op in problem.operations:
        mid, start = assignment[op.id]
        if baseline and op.id in baseline and tuple(baseline[op.id]) != (mid, start):
            candidates.append(("baseline_reversion", op.id, *baseline[op.id]))
        for option in op.options:
            if option.machine_id != mid:
                candidates.append(("alternative_machine", op.id, option.machine_id, start))
        duration = op.option(mid).duration
        if "PEAK" in problem.band[start:start + duration]:
            # One start per contiguous off-peak window, nearest first. This is a
            # sample, so failure cannot prove that all off-peak schedules fail.
            windows = [t for t in range(op.release, min(op.due, problem.horizon) - duration + 1)
                       if all(b == "OFF_PEAK" for b in problem.band[t:t + duration])
                       and (t == op.release or problem.band[t - 1] != "OFF_PEAK")]
            candidates.extend(("off_peak_shift", op.id, mid, t) for t in sorted(windows, key=lambda t: abs(t - start))[:2])
    rows = []
    for kind, oid, mid, start in candidates[:24]:
        if time.monotonic() >= deadline:
            break
        row = check_alternative(problem, assignment, weights, oid, mid, start)
        row["kind"] = kind
        rows.append(row)
    return {"scope": "Sampled single-operation alternatives with all other operations fixed. Not a proof of global causation.",
            "candidates": len(candidates), "checked": len(rows), "truncated": len(rows) < len(candidates), "alternatives": rows}


def evidence_narrative(report):
    lines = ["Alternative checks hold all other operations fixed; they do not establish a unique reason for the solver's choice."]
    # Include one example of each kind; the complete sample is in the trace.
    rows, seen = [], set()
    for row in report["alternatives"]:
        if row["kind"] not in seen:
            rows.append(row)
            seen.add(row["kind"])
    for row in rows:
        label = f"For {row['op_id']}, using {row['machine_id']} at hour {row['start_hour']:g}"
        if not row["feasible"]:
            lines.append(label + " fails: " + "; ".join(c["name"] for c in row["blocking_checks"]) + ".")
        else:
            delta = row["objective_delta"]
            meaning = "worsens" if delta > 0 else "improves" if delta < 0 else "ties"
            lines.append(label + f" is feasible and {meaning} the weighted objective (alternative minus chosen: {delta:+g}).")
    lines.append(f"Checked {report['checked']} sampled alternatives; untested alternatives and coordinated rescheduling may differ.")
    return " ".join(lines)
