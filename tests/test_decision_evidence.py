from agents.decision_evidence import check_alternative, decision_evidence, evidence_narrative
from core.domain import Weights
from core.problem import build_problem
from optimization.cpsat_solver import solve


def test_counterfactual_evidence_rejects_release_violation_and_scores_ties(demo_ds):
    ds = demo_ds.model_copy(deep=True)
    ds.orders = ds.orders[:1]
    ds.orders[0].release_hour = 2
    p = build_problem(ds)
    assignment = solve(p, Weights(), time_limit_s=3, workers=1)["assignment"]
    op = next(k for k in assignment if k.endswith("/FORM"))
    mid, start = assignment[op]
    bad = check_alternative(p, assignment, Weights(), op, mid, 0)
    assert not bad["feasible"]
    assert "C3" in {c["id"] for c in bad["blocking_checks"]}
    assert "objective_delta" not in bad
    same = check_alternative(p, assignment, Weights(), op, mid, start)
    assert same["feasible"] and same["objective_delta"] == 0
    assert all(v == 0 for v in same["metric_deltas"].values())
    report = decision_evidence(p, assignment, Weights())
    assert report["checked"] > 0
    assert "all other operations fixed" in evidence_narrative(report)
    assert "coordinated rescheduling may differ" in evidence_narrative(report)
    short = decision_evidence(p, assignment, Weights(), budget_s=0)
    assert short["checked"] == 0 and short["truncated"]
