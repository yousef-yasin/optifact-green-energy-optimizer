import copy

import pytest

from agents.mission_contract import ReviewedMission, mission_snapshot, validate_mission
from agents.mission_interpreter import interpret_mission
from core.domain import Weights
from core.problem import build_problem
from optimization.cpsat_solver import solve
from optimization.validator import validate


def reviewed(ds, constraints, **kwargs):
    return ReviewedMission(name="constrained mission", dataset_id=ds.info.id,
                           order_ids=[ds.orders[0].id], horizon_hours=ds.info.horizon_hours,
                           weights=Weights().model_dump(), hard_constraints=constraints, **kwargs)


def test_constraint_compilation_and_real_solver(demo_ds):
    order = demo_ds.orders[0]
    constraints = [
        {"kind": "order_window", "order_id": order.id, "earliest_start_hour": 2,
         "latest_finish_hour": order.due_hour},
        {"kind": "avoid_peak"},
        {"kind": "machine_unavailable", "machine_id": demo_ds.machines[0].id, "start_hour": 0, "end_hour": 3},
        {"kind": "machine_unavailable", "machine_id": demo_ds.machines[0].id, "start_hour": 2, "end_hour": 4}]
    before = demo_ds.model_dump()
    mission = reviewed(demo_ds, constraints)
    assert validate_mission(mission, demo_ds).compatible
    ds = mission_snapshot(mission, demo_ds, "snapshot")
    assert demo_ds.model_dump() == before
    p = build_problem(ds)
    result = solve(p, Weights(), time_limit_s=5, workers=1)
    assert result["has_solution"], result
    assert validate(p, result["assignment"])["passed"]
    for oid, (mid, start) in result["assignment"].items():
        assert start * p.slot_hours >= 2
        end = start + p.op(oid).option(mid).duration
        assert end * p.slot_hours <= order.due_hour
        assert all(p.band[t] != "PEAK" for t in range(start, end))
    # Independent validator rejects a manual move into the reviewed release window.
    changed = copy.deepcopy(result["assignment"])
    op = next(k for k in changed if k.endswith("/FORM"))
    changed[op][1] = 0
    assert not validate(p, changed)["passed"]
    for intervals in p.downtime.values():
        assert all(a[1] <= b[0] for a, b in zip(intervals, intervals[1:]))


@pytest.mark.parametrize("constraint", [
    {"kind": "order_window", "order_id": "missing", "latest_finish_hour": 5},
    {"kind": "machine_unavailable", "machine_id": "missing", "start_hour": 1, "end_hour": 2},
    {"kind": "exclude_machines", "machine_ids": ["missing"]},
])
def test_unknown_references_rejected(demo_ds, constraint):
    result = validate_mission(reviewed(demo_ds, [constraint]), demo_ds)
    assert not result.compatible and result.config is None


def test_conflicting_windows_and_scenario_rejected(demo_ds):
    oid = demo_ds.orders[0].id
    constraints = [{"kind": "order_window", "order_id": oid, "earliest_start_hour": 10},
                   {"kind": "order_window", "order_id": oid, "latest_finish_hour": 5}]
    assert not validate_mission(reviewed(demo_ds, constraints), demo_ds).compatible
    assert not validate_mission(reviewed(demo_ds, constraints[:1],
                               scenario={"deadline_shift_hours": 1}), demo_ds).compatible


def test_excluding_all_machines_cannot_produce_a_plan(demo_ds):
    mission = reviewed(demo_ds, [{"kind": "exclude_machines", "machine_ids": [m.id for m in demo_ds.machines]}])
    p = build_problem(mission_snapshot(mission, demo_ds, "excluded"))
    assert solve(p, Weights(), time_limit_s=1, workers=1)["status"] == "INFEASIBLE"


def test_compilation_does_not_hide_invalid_source_downtime(demo_ds):
    from core.domain import Downtime
    ds = demo_ds.model_copy(deep=True)
    ds.downtimes.append(Downtime(machine_id="missing", start_hour=0, end_hour=1, kind="MAINTENANCE"))
    assert not validate_mission(reviewed(ds, [{"kind": "avoid_peak"}]), ds).compatible


def test_peak_windows_cover_partial_slots_and_clock_offset(demo_ds):
    ds = demo_ds.model_copy(deep=True)
    ds.info.horizon_start = ds.info.horizon_start.replace(hour=23, minute=7)
    mission = reviewed(ds, [{"kind": "avoid_peak"}])
    snap = mission_snapshot(mission, ds, "peak")
    for day in range(4):
        for tariff in ds.tariff:
            if tariff.band != "PEAK":
                continue
            a = max(0, day * 24 + tariff.start_hour - 23 - 7 / 60)
            b = min(ds.info.horizon_hours, day * 24 + tariff.end_hour - 23 - 7 / 60)
            if a < b:
                for mid in [m.id for m in ds.machines]:
                    assert any(d.machine_id == mid and d.start_hour <= a and d.end_hour >= b for d in snap.downtimes)


def test_draft_constraints_are_explicit_source_linked_candidates():
    text = "Order ORD-1 must finish by hour 20. Must avoid peak hours. Must exclude machine IM-01."
    draft = interpret_mission(text)
    assert [c.constraint.kind for c in draft.constraint_candidates] == ["order_window", "avoid_peak", "exclude_machines"]
    assert all(c.requires_confirmation and c.source_text in text for c in draft.constraint_candidates)
    for ambiguous in ["Do not avoid peak hours.", "Prefer avoiding peak.", "Must avoid peak unless late."]:
        assert not interpret_mission(ambiguous).constraint_candidates
    assert interpret_mission("يجب تجنب وقت الذروة").constraint_candidates[0].constraint.kind == "avoid_peak"


def test_constraints_survive_review_and_manual_modification(api_client, demo_ds, monkeypatch):
    body = reviewed(demo_ds, [{"kind": "order_window", "order_id": demo_ds.orders[0].id,
                              "earliest_start_hour": 2}], run_async=False, time_limit_s=5).model_dump()
    response = api_client.post("/api/missions/reviewed", json=body)
    assert response.status_code == 201, response.text
    mission = response.json()
    assert mission["status"] == "AWAITING_APPROVAL", mission
    detail = api_client.get(f"/api/missions/{mission['id']}").json()
    plan = api_client.get(f"/api/plans/{detail['active_plan_id']}").json()["plan"]
    form = next(k for k in plan["assignment"] if k.endswith("/FORM"))
    response = api_client.post(f"/api/plans/{plan['id']}/decision", json={
        "action": "MODIFY", "reviewer": "test", "comment": "attempt to bypass reviewed release",
        "modifications": [{"op_id": form, "start_hour": 0}]})
    assert response.status_code == 200, response.text
    assert response.json()["new_plan_status"] == "INVALID"
    assert api_client.post(f"/api/plans/{response.json()['new_plan_id']}/decision", json={
        "action": "APPROVE", "reviewer": "test"}).status_code == 409
    from agents.approval_controller import settings
    monkeypatch.setattr(settings, "agent_timeout_s", 0.001)
    timed_out = api_client.post(f"/api/plans/{plan['id']}/decision", json={
        "action": "MODIFY", "reviewer": "test", "comment": "timeout must not change review state",
        "modifications": [{"op_id": form, "start_hour": 2}]})
    assert timed_out.status_code == 500
    assert "TimeoutError" in timed_out.json()["detail"]
    assert api_client.get(f"/api/plans/{plan['id']}").json()["plan"]["status"] == "PENDING_APPROVAL"
    trace = api_client.get(f"/api/missions/{mission['id']}/trace").json()
    assert trace["runs"][-1]["status"] == "FAILED"
