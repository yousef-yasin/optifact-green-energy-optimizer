from core.domain import Weights


def test_mission_review_rejects_unsupported_scope(api_client, demo_ds):
    payload = {"name": "review", "dataset_id": demo_ds.info.id,
               "order_ids": [demo_ds.orders[0].id], "horizon_hours": demo_ds.info.horizon_hours,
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


def test_interpretation_is_only_a_draft(api_client):
    response = api_client.post("/api/missions/interpret", json={"request": "Produce 500 units and reduce energy"})
    assert response.status_code == 200
    assert response.json()["quantity_units"] == 500
    assert response.json()["clarification_questions"]


def test_interpretation_preserves_source_and_requires_confirmation(api_client):
    text = "Produce 500 units today. Delivery must be on time. Prefer avoiding peak if possible."
    response = api_client.post("/api/missions/interpret", json={"request": text})
    assert response.status_code == 200
    draft = response.json()
    assert draft["request"] == text
    assert {e["kind"] for e in draft["evidence"]} >= {"mandatory_constraint", "preference", "time_reference"}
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
