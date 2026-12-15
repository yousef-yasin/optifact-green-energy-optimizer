import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from agents.llm import grounded
from agents import llm
import httpx
import pytest
from agents.factory_intelligence import capacity_load
from agents.data_quality import DataQualityAgent, inspect_payload, material_sufficiency, referential_integrity
from agents.explanation_agent import compare, infeasible_narrative, narrative, METRICS, ExplanationAgent
from agents import explanation_agent
from agents.mission_interpreter import interpret_mission
from agents.validation_agent import validate_plan
from agents.energy_intelligence import offpeak_capacity
from core.dataset_io import load_dataset
from core.domain import Downtime, MaterialDelivery, MissionConfig, Scenario, Weights, TariffPeriod
from core.problem import build_problem
from optimization.baseline import edd_baseline
from optimization.evaluator import evaluate
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.db import AgentRun, AuditLog, Base, DatasetRow, Mission, ToolCall, utcnow
from app.main import recover_interrupted
from agents import orchestrator
from agents import base as agent_base
from agents.base import Agent, AgentOutcome, AgentStatus, MissionState, ToolRegistry
from agents.isolated import run_isolated
from agents import agent_process
import pickle
import os


def test_grounding_rejects_unverified_small_numbers_and_sign_changes():
    facts = {"change": -8.0, "energy": 100.0}
    assert grounded("Change: -8; energy: 100.", facts)[0]
    assert not grounded("Change: 8; energy: 100.", facts)[0]
    assert not grounded("Saved 5 kWh.", facts)[0]


def test_capacity_analysis_tolerates_unknown_machine_reference():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    ds.routings[0].machine_id = "UNKNOWN"
    result = capacity_load(ds)
    assert "group_load" in result


def test_overlapping_downtime_is_counted_once():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    mid = ds.machines[0].id
    ds.downtimes = [Downtime(machine_id=mid, start_hour=1, end_hour=5, kind="MAINTENANCE"),
                    Downtime(machine_id=mid, start_hour=3, end_hour=7, kind="MAINTENANCE")]
    assert capacity_load(ds)["machine_available_hours"][mid] == ds.info.horizon_hours - 6


def test_late_material_delivery_not_in_horizon_supply():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    mat = ds.materials[0]
    ds.deliveries = [MaterialDelivery(material_id=mat.id, arrival_hour=ds.info.horizon_hours + 1, quantity_kg=100)]
    row = next(x for x in material_sufficiency(ds, Scenario()) if x["material"] == mat.id)
    assert row["available_in_horizon_kg"] == round(mat.initial_stock_kg, 2)


def test_unknown_solver_status_does_not_claim_infeasibility():
    text = infeasible_narrative({"status": "UNKNOWN", "wall_time_s": 1}, {})
    assert "infeasibility has not been established" in text


def test_mission_draft_requires_clarification_and_does_not_invent_constraints():
    draft = interpret_mission("Produce 500 units today and reduce electricity consumption outside peak")
    assert draft.quantity_units == 500
    assert set(draft.objectives) == {"energy", "peak"}
    assert len(draft.clarification_questions) >= 3
    assert draft.unsupported_details


def test_mission_draft_handles_arabic_digits_and_ambiguous_quantities():
    assert interpret_mission("أنتج ٥٠٠ وحدة وقلل استهلاك الكهرباء").quantity_units == 500
    assert interpret_mission("Produce 500 units and 200 units").quantity_units is None


def test_invalid_machine_assignment_fails_validation_without_crashing():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    problem = build_problem(ds, Scenario())
    assignment = edd_baseline(problem)["assignment"]
    schedule, kpis = evaluate(problem, assignment)
    broken = dict(assignment)
    op = next(iter(broken))
    broken[op] = ("UNKNOWN", broken[op][1])
    result = validate_plan(problem, {"assignment": broken, "schedule": schedule, "kpis": kpis}, None, Weights())
    assert not result["passed"]
    assert not next(c for c in result["checks"] if c["id"] == "C10")["passed"]


def test_offpeak_capacity_accounts_for_fractional_downtime():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    ds.info.horizon_hours = 2
    ds.tariff = [TariffPeriod(band="OFF_PEAK", start_hour=0, end_hour=24, price_jod_per_kwh=0.1)]
    mid = ds.machines[0].id
    ds.downtimes = [Downtime(machine_id=mid, start_hour=0.25, end_hour=0.75, kind="MAINTENANCE")]
    assert offpeak_capacity(ds)["available_off_peak_hours"][mid] == 1.5


def test_invalid_persisted_dataset_is_blocked_with_quality_trace(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(orchestrator, "SessionLocal", sessions)
    monkeypatch.setattr(agent_base, "SessionLocal", sessions)
    with sessions() as session:
        session.add(DatasetRow(id="bad", name="bad", is_synthetic=True, source="test", payload={}))
        session.add(Mission(id="mission", dataset_id="bad", name="test", status="CREATED", config={}, created_by="test"))
        session.commit()
    assert orchestrator.run_mission("mission") == "BLOCKED"
    with sessions() as session:
        mission = session.get(Mission, "mission")
        assert mission.status == "BLOCKED"
        assert mission.current_agent is None
        run = session.query(AgentRun).one()
        assert run.agent == "Data Quality Agent" and run.status == "BLOCKED"
        assert "info" in run.output["records"]["missing_fields"]


def test_raw_quality_report_separates_missing_and_invalid_fields():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    payload = ds.model_dump(mode="json")
    del payload["orders"][0]["quantity_units"]
    payload["machines"][0]["nominal_kw"] = -1
    report = inspect_payload(payload)
    assert "orders[0].quantity_units" in report["missing_fields"]
    assert {x["path"] for x in report["invalid_records"]} == {"orders[0]", "machines[0]"}
    assert "orders[1]" in report["valid_records"]
    assert report["invalid_count"] == 2 and report["missing_count"] == 1


def test_quality_report_blocks_cross_record_conflict(monkeypatch):
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    ds.routings[0].machine_id = "UNKNOWN"
    agent = DataQualityAgent("m", 1)
    monkeypatch.setattr(agent, "tool", lambda name, args, fn, summarise=None: fn())
    result = agent.run(MissionState("m", ds, MissionConfig()))
    assert result.status == AgentStatus.BLOCKED
    assert result.output["records"]["invalid_count"] == 0  # individual schema checks only
    assert any(i["code"] == "REF_MACHINE" for i in result.output["blocking_errors"])
    assert "25*critical" in result.output["score_method"]


def test_blocked_approval_cannot_mark_mission_awaiting_approval(tmp_path, monkeypatch):
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    engine = create_engine(f"sqlite:///{(tmp_path / 'approval.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(orchestrator, "SessionLocal", sessions)
    class BlockedApproval:
        name = "Human Approval Controller"
        def __init__(self, mission_id, seq):
            pass
        def execute(self, state):
            return AgentOutcome(status=AgentStatus.BLOCKED, summary="No validated plan")
    monkeypatch.setattr(orchestrator, "ApprovalControllerAgent", BlockedApproval)
    monkeypatch.setattr(orchestrator, "PIPELINE", [BlockedApproval])
    with sessions() as session:
        session.add(DatasetRow(id=ds.info.id, name="test", is_synthetic=True, source="test", payload=ds.model_dump(mode="json")))
        session.add(Mission(id="mission", dataset_id=ds.info.id, name="test", status="CREATED", config={}, created_by="test"))
        session.commit()
    assert orchestrator.run_mission("mission") == "BLOCKED"
    with sessions() as session:
        assert session.get(Mission, "mission").status == "BLOCKED"
        assert session.query(AuditLog).filter_by(event="MISSION_FINISHED").count() == 1


def test_tool_registry_records_unique_names_per_agent():
    registry = ToolRegistry()
    registry.register("agent", "tool")
    registry.register("agent", "tool")
    assert registry.snapshot() == {"agent": ["tool"]}


def test_retry_only_explicit_transient_error_and_trace_every_attempt(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'retry.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(agent_base, "SessionLocal", sessions)
    with sessions() as session:
        session.add(DatasetRow(id="ds", name="test", is_synthetic=True, source="test", payload={}))
        session.add(Mission(id="m", dataset_id="ds", name="test", status="RUNNING", config={}, created_by="test"))
        session.commit()
    attempts = []
    class Transient(Exception):
        pass
    class RetryAgent(Agent):
        name = "retry test"
        def run(self, state):
            def read_only():
                attempts.append(1)
                if len(attempts) == 1:
                    raise Transient("try again")
                return {"value": 1}
            result = self.tool("read", {}, read_only, retries=1, retry_on=(Transient,))
            return AgentOutcome(status=AgentStatus.COMPLETED, summary="done", output=result)
    assert RetryAgent("m", 1).execute(MissionState("m", None, None)).status == AgentStatus.COMPLETED
    with sessions() as session:
        calls = session.query(ToolCall).order_by(ToolCall.seq).all()
        assert [(c.seq, c.status) for c in calls] == [(1, "ERROR"), (2, "OK")]


def test_default_tool_failure_is_not_retried(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'no_retry.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(agent_base, "SessionLocal", sessions)
    with sessions() as session:
        session.add(DatasetRow(id="ds", name="test", is_synthetic=True, source="test", payload={}))
        session.add(Mission(id="m", dataset_id="ds", name="test", status="RUNNING", config={}, created_by="test"))
        session.commit()
    attempts = []
    class FailingAgent(Agent):
        name = "failure test"
        def run(self, state):
            def mutation():
                attempts.append(1)
                raise RuntimeError("failure")
            self.tool("mutation", {}, mutation)
    assert FailingAgent("m", 1).execute(MissionState("m", None, None)).status == AgentStatus.FAILED
    assert len(attempts) == 1
    with sessions() as session:
        assert session.query(ToolCall).count() == 1


def test_isolated_schema_inspection_and_timeout():
    report = run_isolated("inspect_record_schemas", {})
    assert "info" in report["missing_fields"]
    with pytest.raises(TimeoutError, match="terminated"):
        run_isolated("inspect_record_schemas", {}, timeout_s=0.001)
    with pytest.raises(RuntimeError, match="not registered"):
        run_isolated("unknown", {})


def test_agent_worker_resolves_relative_database_before_changing_directory(monkeypatch):
    monkeypatch.setattr(agent_process.settings, "database_url", "sqlite:///backend/test.db")
    captured = {}
    class Result:
        stdout = pickle.dumps(("ok", "state"))
    def fake_run(*args, **kwargs):
        captured.update(kwargs)
        return Result()
    monkeypatch.setattr(agent_process.subprocess, "run", fake_run)
    assert agent_process.run_agent("agent", "m", 1, None, 1) == ("ok", "state")
    expected = os.path.abspath("backend/test.db").replace("\\", "/")
    assert expected in captured["env"]["OPTIFACT_DATABASE_URL"].replace("\\", "/")
    monkeypatch.setattr(agent_process.settings, "database_url", "sqlite:///:memory:")
    with pytest.raises(RuntimeError, match="file-backed"):
        agent_process.run_agent("agent", "m", 1, None, 1)


def test_restart_closes_running_agent_and_audits_once(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'restart.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions() as session:
        session.add(DatasetRow(id="ds", name="test", is_synthetic=True, source="test", payload={}))
        session.add(Mission(id="m", dataset_id="ds", name="test", status="RUNNING", config={}, created_by="test"))
        session.add(AgentRun(mission_id="m", seq=1, agent="test", status="RUNNING", started_at=utcnow()))
        session.commit()
        recover_interrupted(session)
        recover_interrupted(session)
        run = session.query(AgentRun).one()
        assert run.status == "FAILED" and run.finished_at is not None and run.duration_ms >= 0
        assert session.get(Mission, "m").status == "FAILED"
        assert session.query(AuditLog).filter_by(event="MISSION_FINISHED").count() == 1


def test_duplicate_machine_and_routing_are_blocking_data_errors():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    ds.machines.append(ds.machines[0].model_copy())
    ds.routings.append(ds.routings[0].model_copy())
    issues = referential_integrity(ds)
    assert {"DUPLICATE_MACHINE", "DUPLICATE_ROUTING"} <= {i["code"] for i in issues if i["severity"] == "CRITICAL"}


@pytest.fixture(autouse=True)
def enough_memory(monkeypatch):
    """The model is mocked here, so the result must not depend on this computer's free memory."""
    monkeypatch.setattr(llm, "free_ram_gb", lambda: 64.0)


def test_ollama_retries_transient_failure_and_falls_back(monkeypatch):
    monkeypatch.setattr(llm, "llm_status", lambda: {"available": True})
    calls = []
    def fail(*args, **kwargs):
        calls.append(1)
        raise httpx.ConnectError("unavailable")
    monkeypatch.setattr(llm.httpx, "post", fail)
    result = llm.phrase_with_llm({"energy": 100}, "Energy is 100 kWh.")
    assert len(calls) == 2
    assert result["source"] == "deterministic"
    assert result["text"] == "Energy is 100 kWh."


def test_ollama_recovers_from_transient_error_and_rejects_invented_number(monkeypatch):
    monkeypatch.setattr(llm, "llm_status", lambda: {"available": True})
    responses = iter([httpx.ConnectError("temporary"), "Energy is 100 kWh.", "Saved 42 kWh."])
    class Response:
        def __init__(self, text):
            self.text = text
        def raise_for_status(self):
            pass
        def json(self):
            return {"response": self.text}
    def post(*args, **kwargs):
        item = next(responses)
        if isinstance(item, Exception):
            raise item
        return Response(item)
    monkeypatch.setattr(llm.httpx, "post", post)
    facts = {"energy": 100}
    assert llm.phrase_with_llm(facts, "Energy is 100 kWh.")["source"] == "llm"
    rejected = llm.phrase_with_llm(facts, "Energy is 100 kWh.")
    assert rejected["source"] == "deterministic"
    assert rejected["rejected_numbers"] == [42]


def test_ollama_rejects_unsupported_qualitative_claim(monkeypatch):
    monkeypatch.setattr(llm, "llm_status", lambda: {"available": True})
    class Response:
        def raise_for_status(self):
            pass
        def json(self):
            return {"response": "Energy fell to 100 kWh because maintenance required it."}
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **kw: Response())
    result = llm.phrase_with_llm({"energy": 100}, "Energy is 100 kWh.")
    assert result["source"] == "deterministic"
    assert result["text"] == "Energy is 100 kWh."


def test_explanation_reports_cost_energy_tradeoff_without_causal_guess():
    base = {key: 100.0 for key, _, _ in METRICS}
    base.update(process_kwh=90.0, changeover_kwh=10.0, avg_price_jod_per_kwh=1.0,
                scrap_kg=80.0, purge_kg=20.0)
    opt = dict(base, total_kwh=110.0, electricity_cost_jod=88.0, process_kwh=100.0,
               avg_price_jod_per_kwh=0.8, late_orders=[], orders_on_time=2, orders_total=2, co2e=None)
    comparison = compare(base, opt)
    text = narrative({"status": "OPTIMAL", "gap_pct": 0, "wall_time_s": 1}, comparison,
                     base, opt, {"summary": "12/12 checks passed"}, True)
    assert "does NOT fall" in text
    assert "+10.0 kWh" in text and "-12.00 JOD" in text
    assert "because" not in text.replace("because no documented", "")


def test_invalid_baseline_is_not_used_for_comparison(monkeypatch):
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    state = MissionState(mission_id="m", dataset=ds, config=None,
                         baseline_eval={"validation": {"passed": False}},
                         optimized={"kpis": {}, "validation": {"passed": True}},
                         solver={"status": "FEASIBLE"})
    agent = ExplanationAgent("m", 1)
    monkeypatch.setattr(agent, "tool", lambda name, args, fn, summarise=None: fn())
    monkeypatch.setattr(explanation_agent, "phrase_with_llm", lambda facts, text: {"text": text, "source": "deterministic"})
    agent.run(state)
    assert state.optimized["explanation"]["comparison"] is None
    assert "baseline did not pass" in state.optimized["explanation"]["text"]


@pytest.mark.parametrize("selection,accepted", [
    ('{"highlight_sentence_ids":[1]}', True),
    ('{"highlight_sentence_ids":[10]}', False),
    ('{"highlight_sentence_ids":[true]}', False),
    ('{"highlight_sentence_ids":[1,1]}', False),
    ('{"highlight_sentence_ids":[1],"claim":"invented"}', False),
])
def test_llm_highlights_use_only_exact_verified_sentences(monkeypatch, selection, accepted):
    monkeypatch.setattr(llm, "llm_status", lambda: {"available": True})
    class Response:
        def raise_for_status(self):
            pass
        def json(self):
            return {"response": selection}
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **kw: Response())
    briefing = "Synthetic data. Energy is 100 kWh. Cost increased."
    result = llm.phrase_with_llm({"energy": 100}, briefing)
    assert (result["source"] == "llm") == accepted
    assert briefing in result["text"]
    if accepted:
        assert "- Energy is 100 kWh." in result["text"]
