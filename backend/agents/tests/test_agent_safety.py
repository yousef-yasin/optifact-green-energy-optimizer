import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from agents.llm import grounded
from agents import llm
import httpx
from agents.factory_intelligence import capacity_load
from agents.data_quality import material_sufficiency, referential_integrity
from agents.explanation_agent import infeasible_narrative
from agents.mission_interpreter import interpret_mission
from agents.validation_agent import validate_plan
from agents.energy_intelligence import offpeak_capacity
from core.dataset_io import load_dataset
from core.domain import Downtime, MaterialDelivery, Scenario, Weights, TariffPeriod
from core.problem import build_problem
from optimization.baseline import edd_baseline
from optimization.evaluator import evaluate
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.db import Base, DatasetRow, Mission
from agents import orchestrator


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


def test_invalid_persisted_dataset_marks_mission_failed(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    monkeypatch.setattr(orchestrator, "SessionLocal", sessions)
    with sessions() as session:
        session.add(DatasetRow(id="bad", name="bad", is_synthetic=True, source="test", payload={}))
        session.add(Mission(id="mission", dataset_id="bad", name="test", status="CREATED", config={}, created_by="test"))
        session.commit()
    assert orchestrator.run_mission("mission") == "FAILED"
    with sessions() as session:
        mission = session.get(Mission, "mission")
        assert mission.status == "FAILED"
        assert mission.current_agent is None
        assert "ValidationError" in mission.error


def test_duplicate_machine_and_routing_are_blocking_data_errors():
    root = Path(__file__).resolve().parents[3]
    ds = load_dataset(root / "datasets" / "demo_factory")
    ds.machines.append(ds.machines[0].model_copy())
    ds.routings.append(ds.routings[0].model_copy())
    issues = referential_integrity(ds)
    assert {"DUPLICATE_MACHINE", "DUPLICATE_ROUTING"} <= {i["code"] for i in issues if i["severity"] == "CRITICAL"}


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
