"""End-to-end: agents -> solver -> validation -> human approval gate -> execution -> reports."""
import pytest
from fastapi.testclient import TestClient

from agents.llm import grounded
from agents import orchestrator
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def mission(client):
    r = client.post("/api/missions", json={"name": "test mission", "time_limit_s": 25, "run_async": False,
                                           "created_by": "tester"})
    assert r.status_code == 201, r.text
    return client.get(f"/api/missions/{r.json()['id']}").json()


def test_health(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and len(h["agents"]) == 8


def test_mission_runs_all_agents(client, mission):
    assert mission["status"] == "AWAITING_APPROVAL", mission.get("error")
    trace = client.get(f"/api/missions/{mission['id']}/trace").json()
    names = [r["agent"] for r in trace["runs"]]
    assert names == trace["pipeline"]
    assert all(r["status"] in ("COMPLETED", "WARNING") for r in trace["runs"])
    assert all(len(r["tool_calls"]) >= 1 for r in trace["runs"])
    opt = next(r for r in trace["runs"] if r["agent"] == "Optimization Agent")
    assert opt["output"]["status"] in ("OPTIMAL", "FEASIBLE")


def test_approval_gate_and_modify_flow(client, mission):
    pid = mission["active_plan_id"]
    plan = client.get(f"/api/plans/{pid}").json()["plan"]
    assert plan["status"] == "PENDING_APPROVAL" and plan["validation"]["passed"]

    # 1) execution is impossible before approval
    r = client.post(f"/api/plans/{pid}/execute", json={"actor": "operator"})
    assert r.status_code == 409

    # 2) reject requires a reason
    r = client.post(f"/api/plans/{pid}/decision", json={"action": "REJECT", "reviewer": "qa", "comment": ""})
    assert r.status_code == 422

    # 3) invalid modification (into IM-02 maintenance 32-38 h) is revalidated and refused
    form_on_im02 = next((k for k, v in plan["assignment"].items() if k.endswith("/FORM") and v[0] == "IM-02"), None)
    target = form_on_im02 or next(k for k in plan["assignment"] if k.startswith("SO-104/FORM"))
    r = client.post(f"/api/plans/{pid}/decision", json={
        "action": "MODIFY", "reviewer": "planner", "comment": "try maintenance slot",
        "modifications": [{"op_id": target, "machine_id": "IM-02", "start_hour": 33}]})
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["validation_passed"] is False and res["new_plan_status"] == "INVALID"
    invalid_id = res["new_plan_id"]
    r = client.post(f"/api/plans/{invalid_id}/decision", json={"action": "APPROVE", "reviewer": "manager"})
    assert r.status_code == 409
    assert client.get(f"/api/plans/{pid}").json()["plan"]["status"] == "PENDING_APPROVAL"

    # 4) a valid modification (no-op move to same slot) creates a new revalidated version
    m, s = plan["assignment"][target]
    r = client.post(f"/api/plans/{pid}/decision", json={
        "action": "MODIFY", "reviewer": "planner", "comment": "confirm slot",
        "modifications": [{"op_id": target, "machine_id": m, "start_hour": s * 0.25}]})
    res = r.json()
    assert res["validation_passed"] is True and res["new_plan_status"] == "PENDING_APPROVAL"
    new_id = res["new_plan_id"]
    assert client.get(f"/api/plans/{pid}").json()["plan"]["status"] == "SUPERSEDED"
    r = client.post(f"/api/plans/{pid}/decision", json={"action": "APPROVE", "reviewer": "manager"})
    assert r.status_code == 409  # superseded plans cannot be approved

    # 5) approve, then execute
    r = client.post(f"/api/plans/{new_id}/decision", json={"action": "APPROVE", "reviewer": "plant manager",
                                                           "comment": "ok"})
    assert r.status_code == 200 and r.json()["plan_status"] == "APPROVED"
    r = client.post(f"/api/plans/{new_id}/execute", json={"actor": "shift lead"})
    assert r.status_code == 200, r.text
    assert r.json()["plan_status"] == "EXECUTED"
    r = client.post(f"/api/plans/{new_id}/execute", json={"actor": "shift lead"})
    assert r.status_code == 409  # cannot execute twice
    detail = client.get(f"/api/plans/{new_id}").json()
    assert detail["execution"]["impact"]["simulated"] is True
    events = [a["event"] for a in client.get("/api/audit", params={"mission_id": mission["id"]}).json()]
    for e in ("PLAN_MODIFIED", "PLAN_APPROVED", "PLAN_EXECUTED", "EXECUTION_BLOCKED", "DECISION_REFUSED"):
        assert e in events

    # 6) reports
    for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK"), ("csv", b"# OPTIFACT")):
        r = client.get(f"/api/plans/{new_id}/report.{fmt}")
        assert r.status_code == 200 and r.content.startswith(magic)


def test_infeasible_mission(client):
    r = client.post("/api/missions", json={"name": "stress", "time_limit_s": 25, "run_async": False,
                                           "scenario": {"deadline_shift_hours": -26}})
    m = client.get(f"/api/missions/{r.json()['id']}").json()
    assert m["status"] in ("INFEASIBLE", "NO_SOLUTION")
    assert all(p["status"] != "PENDING_APPROVAL" for p in m["plans"])


def test_llm_grounding_rejects_invented_numbers():
    facts = {"total_kwh": 8958.75, "cost": 794.27}
    assert grounded("Consumption is 8958.8 kWh and cost 794.27 JOD.", facts)[0]
    ok, bad = grounded("We saved 23 percent and 1500 kWh.", facts)
    assert not ok and 1500.0 in bad


def test_agent_timeout_fails_mission_and_closes_trace(client, monkeypatch):
    monkeypatch.setattr(orchestrator.settings, "agent_timeout_s", 0.001)
    response = client.post("/api/missions", json={"name": "timeout", "run_async": False})
    assert response.status_code == 201
    mission = response.json()
    assert mission["status"] == "FAILED"
    assert "terminated" in mission["error"]
    trace = client.get(f"/api/missions/{mission['id']}/trace").json()
    assert trace["runs"][0]["status"] == "FAILED"
    assert trace["runs"][0]["agent"] == "Factory Intelligence Agent"
    assert not client.get(f"/api/missions/{mission['id']}").json()["plans"]
