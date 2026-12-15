"""Reliability under repeated runs, changed inputs, races and failures. Disposable data only (see conftest.py)."""
import copy
import threading

import pytest
from sqlalchemy import func, select

from agents import approval_controller as ac
from app.db import Decision, Execution, Mission, Plan, SessionLocal
from core.domain import Downtime, Weights
from core.problem import build_problem
from optimization.baseline import edd_baseline
from optimization.cpsat_solver import solve
from optimization.evaluator import evaluate
from optimization.objective import objective_from_schedule
from optimization.validator import validate


def _tuple(a):
    return {k: tuple(v) for k, v in a.items()}


def _solve_valid(p, seconds=10):
    """Solve from the baseline hint; the result must validate and never be worse than the baseline."""
    b = edd_baseline(p)
    r = solve(p, Weights(), time_limit_s=seconds, workers=8, hint=b["assignment"])
    assert r["status"] in ("OPTIMAL", "FEASIBLE"), r["status"]
    a = _tuple(r["assignment"])
    v = validate(p, a)
    assert v["passed"], [c for c in v["checks"] if not c["passed"]]
    so, _ = evaluate(p, a)
    sb, _ = evaluate(p, b["assignment"])
    assert objective_from_schedule(p, so, Weights())["total"] <= objective_from_schedule(p, sb, Weights())["total"]
    return a


# ----------------------------------------------------------------------------- repeated identical runs
def test_identical_input_gives_identical_baseline_kpis_and_validation(demo_ds):
    runs = []
    for _ in range(2):
        p = build_problem(copy.deepcopy(demo_ds))
        b = edd_baseline(p)
        runs.append((b["assignment"], evaluate(p, b["assignment"]), validate(p, b["assignment"])))
    assert runs[0] == runs[1]


def test_repeated_solves_are_each_valid_and_not_worse_than_baseline(demo_ds):
    """The time-limited multi-worker search may return different plans; every one must still be valid."""
    p = build_problem(demo_ds)
    for _ in range(2):
        _solve_valid(p, seconds=8)


# ----------------------------------------------------------------------------- changed inputs
def test_changed_tariff_changes_cost_but_not_energy(demo_ds):
    ds = copy.deepcopy(demo_ds)
    for t in ds.tariff:
        if t.band == "PEAK":
            t.price_jod_per_kwh = round(t.price_jod_per_kwh * 1.5, 4)
    p0, p1 = build_problem(demo_ds), build_problem(ds)
    a = edd_baseline(p0)["assignment"]
    _, k0 = evaluate(p0, a)
    _, k1 = evaluate(p1, a)
    assert k1["total_kwh"] == k0["total_kwh"] and k1["peak_kwh"] == k0["peak_kwh"]
    peak_price = next(t.price_jod_per_kwh for t in demo_ds.tariff if t.band == "PEAK")
    assert k1["electricity_cost_jod"] - k0["electricity_cost_jod"] == pytest.approx(0.5 * peak_price * k0["peak_kwh"], abs=0.01)
    _solve_valid(p1)


def test_machine_taken_offline_is_respected(demo_ds):
    ds = copy.deepcopy(demo_ds)
    ds.downtimes.append(Downtime(machine_id="IM-01", start_hour=0, end_hour=24, kind="MAINTENANCE",
                                 description="test: unexpected breakdown"))
    p = build_problem(ds)
    a = _solve_valid(p)
    sched, _ = evaluate(p, a)
    first_day = 24 * 60 // ds.info.slot_minutes
    assert not [o for o in sched["operations"] if o["machine_id"] == "IM-01" and o["start"] < first_day]


# ----------------------------------------------------------------------------- races and failures at the gate
@pytest.fixture()
def pending_plan(api_client):
    r = api_client.post("/api/missions", json={"name": "reliability", "time_limit_s": 25, "run_async": False,
                                               "created_by": "tester"})
    assert r.status_code == 201, r.text
    m = api_client.get(f"/api/missions/{r.json()['id']}").json()
    assert m["status"] == "AWAITING_APPROVAL", m.get("error")
    return m["id"], m["active_plan_id"]


def _race(fn, n=2):
    """Start n calls together; return (successes, ApprovalError codes)."""
    barrier, ok, codes, lock = threading.Barrier(n), [], [], threading.Lock()

    def call():
        barrier.wait()
        try:
            res = fn()
            with lock:
                ok.append(res)
        except ac.ApprovalError as exc:
            with lock:
                codes.append(exc.code)
    threads = [threading.Thread(target=call) for _ in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    return ok, codes


def _count(model, **where):
    with SessionLocal() as s:
        q = select(func.count()).select_from(model)
        for k, v in where.items():
            q = q.where(getattr(model, k) == v)
        return s.scalar(q)


def test_simultaneous_approvals_and_releases_take_effect_once(pending_plan):
    mission_id, pid = pending_plan
    with pytest.raises(ac.ApprovalError) as exc:
        ac.execute(pid, "operator")
    assert exc.value.code == 409 and _count(Execution, mission_id=mission_id) == 0

    ok, codes = _race(lambda: ac.decide(pid, "APPROVE", "plant manager", "race test"))
    assert len(ok) == 1 and codes == [409]
    assert _count(Decision, plan_id=pid, action="APPROVE") == 1

    ok, codes = _race(lambda: ac.execute(pid, "operator"))
    assert len(ok) == 1 and codes == [409]
    assert _count(Execution, mission_id=mission_id) == 1


def test_failure_during_release_leaves_the_plan_approved_and_retryable(pending_plan, monkeypatch):
    mission_id, pid = pending_plan
    ac.decide(pid, "APPROVE", "plant manager", "failure test")

    def broken(*_a, **_k):
        raise RuntimeError("simulated database failure during release")
    monkeypatch.setattr(ac, "compare", broken)
    with pytest.raises(ac.ApprovalError) as exc:
        ac.execute(pid, "operator")
    assert exc.value.code == 500
    with SessionLocal() as s:
        assert s.get(Plan, pid).status == "APPROVED"
        assert s.get(Mission, mission_id).status == "APPROVED"
    assert _count(Execution, mission_id=mission_id) == 0

    monkeypatch.undo()
    assert ac.execute(pid, "operator")["plan_status"] == "EXECUTED"
    assert _count(Execution, mission_id=mission_id) == 1
