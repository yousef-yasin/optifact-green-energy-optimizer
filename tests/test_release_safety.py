"""Guards found missing by the end-to-end run: one release per mission, one active mission, safe reports, solver time."""
import io

import pytest
from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy import select

from agents import orchestrator
from agents.explanation_agent import upstream_findings
from app import main
from app.config import ROOT, settings
from app.db import Decision, Execution, Mission, Plan, SessionLocal, engine
from core.domain import MissionConfig

COPIED = ("kind", "assignment", "schedule", "kpis", "validation", "solver", "explanation")


@pytest.fixture
def copy_mission(pending_plan):
    """Copy a really solved mission (no new solve) with the given plan states and names."""
    def make(*statuses, name="copy", reviewer="qa"):
        with SessionLocal() as s:
            src = s.get(Plan, pending_plan)
            old = s.get(Mission, src.mission_id)
            base = s.scalar(select(Plan).where(Plan.mission_id == old.id, Plan.kind == "BASELINE"))
            m = Mission(dataset_id=old.dataset_id, name=name, status=statuses[0], config=old.config, created_by=reviewer)
            s.add(m)
            s.flush()
            plans = []
            for version, (row, status) in enumerate([(base, "REFERENCE"), *((src, st) for st in statuses)]):
                plans.append(Plan(mission_id=m.id, version=version, status=status, **{k: getattr(row, k) for k in COPIED}))
            s.add_all(plans)
            s.flush()
            s.add(Decision(plan_id=plans[1].id, mission_id=m.id, action="APPROVE", reviewer=reviewer))
            s.commit()
            return m.id, [p.id for p in plans[1:]]
    return make


def test_tests_never_bind_to_the_real_database():
    assert str(ROOT / "backend" / "optifact.db") not in str(engine.url).replace("/", "\\") and "optifact_test_" in str(engine.url)


@pytest.mark.parametrize("decided", ["APPROVED", "EXECUTED"])
def test_leftover_draft_cannot_reopen_a_decided_mission(api_client, copy_mission, decided):
    mid, (_, draft) = copy_mission(decided, "INVALID")
    with SessionLocal() as s:
        op, (machine, slot) = next(iter(s.get(Plan, draft).assignment.items()))
    r = api_client.post(f"/api/plans/{draft}/decision", json={"action": "MODIFY", "reviewer": "late", "modifications": [
        {"op_id": op, "machine_id": machine, "start_hour": slot * 0.25}]})
    assert r.status_code == 409 and "already decided" in r.json()["detail"]
    m = api_client.get(f"/api/missions/{mid}").json()
    assert m["status"] == decided and not [p for p in m["plans"] if p["status"] == "PENDING_APPROVAL"]


def test_a_mission_is_released_at_most_once(api_client, copy_mission):
    _, (first, second) = copy_mission("APPROVED", "APPROVED")
    with SessionLocal() as s:  # two approved plans can only come from data written before the guard existed
        s.add(Decision(plan_id=second, mission_id=s.get(Plan, second).mission_id, action="APPROVE", reviewer="qa"))
        s.commit()
    assert api_client.post(f"/api/plans/{first}/execute", json={"actor": "lead"}).status_code == 200
    r = api_client.post(f"/api/plans/{second}/execute", json={"actor": "lead"})
    assert r.status_code == 409 and "already been released" in r.json()["detail"]
    with SessionLocal() as s:
        assert s.get(Plan, second).status == "APPROVED"  # the refused release changed nothing
        assert len(s.scalars(select(Execution).where(Execution.plan_id.in_([first, second]))).all()) == 1


def test_a_mission_waiting_for_its_worker_already_blocks_the_next_one(api_client, monkeypatch):
    monkeypatch.setattr(main, "start_mission_async", lambda mid: None)
    first = api_client.post("/api/missions", json={})
    try:
        assert first.status_code == 201 and first.json()["status"] == "CREATED"
        assert api_client.post("/api/missions", json={}).status_code == 409
    finally:
        with SessionLocal() as s:
            s.get(Mission, first.json()["id"]).status = "FAILED"
            s.commit()


def test_solver_may_use_its_whole_time_limit(monkeypatch):
    monkeypatch.setattr(settings, "agent_timeout_s", 300)
    long = MissionConfig(time_limit_s=300)
    assert orchestrator._agent_timeout(orchestrator.OptimizationAgent, long) >= 300 + 30
    assert orchestrator._agent_timeout(orchestrator.OptimizationAgent, MissionConfig(time_limit_s=10)) == 300
    assert orchestrator._agent_timeout(orchestrator.ValidationAgent, long) == 300


def test_user_text_cannot_break_or_script_the_reports(api_client, copy_mission):
    _, (pid,) = copy_mission("APPROVED", name='<b>R&D "x" <i', reviewer="=1+1")
    assert api_client.post(f"/api/plans/{pid}/execute", json={"actor": '=HYPERLINK("http://x","y")'}).status_code == 200
    pdf = api_client.get(f"/api/plans/{pid}/report.pdf")
    assert pdf.status_code == 200 and '<b>R&D "x" <i' in PdfReader(io.BytesIO(pdf.content)).pages[0].extract_text()
    wb = load_workbook(io.BytesIO(api_client.get(f"/api/plans/{pid}/report.xlsx").content))
    cells = [c for ws in wb for row in ws.iter_rows() for c in row]
    assert any(str(c.value).startswith("=HYPERLINK") for c in cells) and not [c for c in cells if c.data_type == "f"]


def test_explanation_uses_the_earlier_agents_findings():
    facts = {"capacity": {"bottleneck": {"machines": ["BM-01"], "load_pct": 46.8}}, "energy": {"bounds": {"process_kwh_lower_bound": 100.0}},
             "data_quality": {"issues": [{"severity": "WARNING", "message": "resin is short"}, {"severity": "INFO", "message": "x"}]}}
    text = upstream_findings(facts, {"process_kwh": 110.0})
    assert "BM-01" in text and "46.8%" in text and "1 warning(s), e.g. resin is short." in text and "10.0% above" in text
    assert upstream_findings({}, {"process_kwh": 1.0}) == ""
