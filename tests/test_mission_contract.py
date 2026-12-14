from core.domain import Weights
from app.db import DatasetRow, SessionLocal
import copy
import json

from agents import mission_interpreter


def test_mission_review_rejects_unsupported_scope(api_client, demo_ds):
    payload = {"name": "review", "dataset_id": demo_ds.info.id,
               "order_ids": ["unknown-order"], "horizon_hours": demo_ds.info.horizon_hours + 1,
               "weights": Weights().model_dump()}
    review = api_client.post("/api/missions/review", json=payload)
    assert review.status_code == 200
    assert not review.json()["compatible"]
    assert review.json()["config"] is None
    assert api_client.post("/api/missions/reviewed", json=payload).status_code == 422


def test_reviewed_mission_runs_real_agent_pipeline(api_client, demo_ds):
    payload = {"name": "reviewed mission", "dataset_id": demo_ds.info.id,
               "order_ids": [o.id for o in demo_ds.orders], "horizon_hours": demo_ds.info.horizon_hours,
               "weights": Weights().model_dump(), "run_async": False, "time_limit_s": 25}
    assert api_client.post("/api/missions/review", json=payload).json()["compatible"]
    response = api_client.post("/api/missions/reviewed", json=payload)
    assert response.status_code == 201, response.text
    mission = response.json()
    assert mission["status"] == "AWAITING_APPROVAL", mission.get("error")
    trace = api_client.get(f"/api/missions/{mission['id']}/trace").json()
    assert len(trace["runs"]) == 8


def test_reviewed_subset_uses_snapshot_for_solver_and_revalidation(api_client, demo_ds):
    selected = demo_ds.orders[0]
    payload = {"name": "subset mission", "dataset_id": demo_ds.info.id,
               "order_ids": [selected.id], "horizon_hours": demo_ds.info.horizon_hours - 1,
               "weights": Weights().model_dump(), "run_async": False, "time_limit_s": 25}
    assert api_client.post("/api/missions/review", json=payload).json()["compatible"]
    response = api_client.post("/api/missions/reviewed", json=payload)
    assert response.status_code == 201, response.text
    mission = response.json()
    assert mission["status"] == "AWAITING_APPROVAL", mission.get("error")
    assert mission["dataset_id"] != demo_ds.info.id
    snapshot = api_client.get(f"/api/datasets/{mission['dataset_id']}").json()
    assert [order["id"] for order in snapshot["orders"]] == [selected.id]
    assert snapshot["info"]["horizon_hours"] == demo_ds.info.horizon_hours - 1
    detail = api_client.get(f"/api/missions/{mission['id']}").json()
    plan = api_client.get(f"/api/plans/{detail['active_plan_id']}").json()["plan"]
    assert all(op.startswith(selected.id + "/") for op in plan["assignment"])
    op, (machine, slot) = next(iter(plan["assignment"].items()))
    with SessionLocal() as session:
        source = session.get(DatasetRow, demo_ds.info.id)
        original = copy.deepcopy(source.payload)
        changed = copy.deepcopy(original)
        changed["orders"][0]["quantity_units"] *= 3
        source.payload = changed
        session.commit()
    try:
        modified = api_client.post(f"/api/plans/{plan['id']}/decision", json={
            "action": "MODIFY", "reviewer": "test", "comment": "same slot",
            "modifications": [{"op_id": op, "machine_id": machine,
                               "start_hour": slot * snapshot["info"]["slot_minutes"] / 60}]})
    finally:
        with SessionLocal() as session:
            session.get(DatasetRow, demo_ds.info.id).payload = original
            session.commit()
    assert modified.status_code == 200, modified.text
    assert modified.json()["validation_passed"]


def test_interpretation_is_only_a_draft(api_client):
    response = api_client.post("/api/missions/interpret", json={"request": "Produce 500 units and reduce energy"})
    assert response.status_code == 200
    assert response.json()["quantity_units"] == 500
    assert response.json()["clarification_questions"]


def test_interpretation_preserves_source_and_requires_confirmation(api_client):
    text = "Produce 500 units today. Delivery must be on time. Prefer avoiding peak if possible. Prioritize energy."
    response = api_client.post("/api/missions/interpret", json={"request": text})
    assert response.status_code == 200
    draft = response.json()
    assert draft["request"] == text
    assert {e["kind"] for e in draft["evidence"]} >= {"mandatory_constraint", "preference", "time_reference", "priority"}
    assert all(e["source_text"] in text and e["requires_confirmation"] for e in draft["evidence"])
    assert any("timezone" in question for question in draft["clarification_questions"])


def test_interpretation_does_not_guess_ambiguous_quantities_or_time(api_client):
    response = api_client.post("/api/missions/interpret", json={"request": "أنتج ٥٠٠ وحدة و ٢٠٠ وحدة اليوم"})
    draft = response.json()
    assert draft["quantity_units"] is None
    assert any("Multiple quantities" in q for q in draft["clarification_questions"])
    assert any(e["source_text"] == "اليوم" for e in draft["evidence"])
    assert api_client.post("/api/missions/interpret", json={"request": "   "}).status_code == 422


def test_review_rejects_unrecognized_constraints(api_client, demo_ds):
    payload = {"name": "review", "dataset_id": demo_ds.info.id,
               "order_ids": [o.id for o in demo_ds.orders], "horizon_hours": demo_ds.info.horizon_hours,
               "weights": Weights().model_dump(), "hard_constraints": ["avoid peak"]}
    assert api_client.post("/api/missions/review", json=payload).status_code == 422
    del payload["hard_constraints"]
    payload["scenario"] = {"avoid_peak": True}
    assert api_client.post("/api/missions/review", json=payload).status_code == 422
    del payload["scenario"]
    payload["weights"]["delivery"] = 10
    assert api_client.post("/api/missions/review", json=payload).status_code == 422


def test_llm_mission_candidates_must_quote_the_request(monkeypatch):
    monkeypatch.setattr(mission_interpreter.settings, "llm_mode", "auto")
    class Response:
        def raise_for_status(self):
            pass
        def json(self):
            return {"response": json.dumps({"evidence": [
                {"kind": "priority", "source_text": "Focus on cost"},
                {"kind": "mandatory_constraint", "source_text": "invented requirement"},
                {"kind": "unknown", "source_text": "Focus on cost"}]})}
    sent = {}
    monkeypatch.setattr(mission_interpreter.httpx, "post", lambda *args, **kwargs: sent.update(kwargs["json"]) or Response())
    draft = mission_interpreter.interpret_mission("Focus on cost", use_llm=True)
    assert draft.provider == "ollama"
    kinds = sent["format"]["properties"]["evidence"]["items"]["properties"]["kind"]["enum"]
    assert sent["keep_alive"] == "0s" and "|" not in sent["prompt"] and set(kinds) == {"priority", "mandatory_constraint", "preference", "time_reference"}
    assert any(e.kind == "priority" and e.source_text == "Focus on cost" for e in draft.evidence)
    assert all(e.source_text in draft.request and e.requires_confirmation for e in draft.evidence)
    assert draft.quantity_units is None


def test_llm_mission_failure_preserves_deterministic_draft(monkeypatch):
    monkeypatch.setattr(mission_interpreter.settings, "llm_mode", "auto")
    def fail(*args, **kwargs):
        raise mission_interpreter.httpx.ConnectError("offline")
    monkeypatch.setattr(mission_interpreter.httpx, "post", fail)
    draft = mission_interpreter.interpret_mission("Produce 500 units", use_llm=True)
    assert draft.provider == "deterministic" and draft.quantity_units == 500
