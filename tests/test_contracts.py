"""API contract tests.

1. The committed contracts (contracts/openapi.json, contracts/schemas/*) match the code.
2. Every route is typed and documents its error responses with the shared error models.
3. Backward compatibility: for every endpoint, the JSON served through the response
   model is IDENTICAL to the untyped dict the handler produced before typing
   (no field dropped, added, renamed or re-valued).
4. Every response model is exercised with live data, rejects unknown fields and
   round-trips; enums match the values the backend can actually emit.
"""
from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

import pytest
from fastapi import Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, TypeAdapter, ValidationError

from agents import approval_controller
from agents.base import AgentStatus
from agents.orchestrator import AGENT_NAMES
from app import contracts
from app import main
from app import schemas as sc
from app.db import SessionLocal
from optimization.cpsat_solver import STATUS as SOLVER_STATUS

ROOT = Path(__file__).resolve().parents[1]
REQUEST_ONLY = {sc.MissionCreate, sc.DecisionIn, sc.ExecuteIn, sc.Modification, sc.DatasetIn}  # responses use StoredModification
SEEN: dict[type, list[BaseModel]] = {}  # response model class -> live instances validated in this module


def _literal_values(alias: Any) -> set[str]:
    return set(alias.__args__)


def _collect(obj: Any) -> None:
    if isinstance(obj, BaseModel):
        SEEN.setdefault(type(obj), []).append(obj)
        for name in type(obj).model_fields:
            _collect(getattr(obj, name))
    elif isinstance(obj, (list, tuple)):
        for x in obj:
            _collect(x)
    elif isinstance(obj, dict):
        for x in obj.values():
            _collect(x)


def _strict_diff(a: Any, b: Any, path: str = "$") -> list[str]:
    """Differences including JSON type (so 12 vs 12.0 and missing/extra keys are reported)."""
    if type(a) is not type(b):
        return [f"{path}: served {type(a).__name__} {a!r:.60} != raw {type(b).__name__} {b!r:.60}"]
    if isinstance(a, dict):
        out = [f"{path}.{k}: key added" for k in a.keys() - b.keys()]
        out += [f"{path}.{k}: key dropped" for k in b.keys() - a.keys()]
        for k in a.keys() & b.keys():
            out += _strict_diff(a[k], b[k], f"{path}.{k}")
        return out
    if isinstance(a, list):
        if len(a) != len(b):
            return [f"{path}: length {len(a)} != {len(b)}"]
        return [d for i, (x, y) in enumerate(zip(a, b)) for d in _strict_diff(x, y, f"{path}[{i}]")]
    return [] if a == b else [f"{path}: {a!r:.60} != {b!r:.60}"]


def check_same(model: Any, served: Any, raw: Any) -> None:
    """Served JSON must equal the pre-contract handler output (type-exact) and validate against `model`."""
    diffs = _strict_diff(served, jsonable_encoder(raw))
    assert not diffs, "response model changed the payload:\n" + "\n".join(diffs[:20])
    _collect(TypeAdapter(model).validate_python(served))


def test_strict_diff_detects_changes():
    assert _strict_diff({"a": 1, "b": [1.5]}, {"a": 1, "b": [1.5]}) == []
    assert _strict_diff({"a": 12.0}, {"a": 12})  # int served as float
    assert _strict_diff({"a": 1}, {"a": 1, "b": None})  # dropped key
    assert _strict_diff({"a": 1, "b": None}, {"a": 1})  # invented null


# ----------------------------------------------------------------------------- 1. committed contract files
def test_committed_contracts_match_code():
    problems = contracts.check_contracts()
    assert problems == [], "Run `python scripts/export_contracts.py` and commit:\n" + "\n".join(problems)


def test_every_exported_schema_is_standalone_draft_2020_12():
    files = sorted(contracts.SCHEMAS_DIR.glob("*.schema.json"))
    assert {f.name[: -len(".schema.json")] for f in files} == set(sc.CONTRACT_MODELS)
    for f in files:
        doc = contracts._load(f)
        assert doc["$schema"] == contracts.JSON_SCHEMA_DIALECT
        assert doc["$id"] == f.name
        refs = set(re.findall(r'"\$ref": "([^"]+)"', f.read_text(encoding="utf-8")))
        for ref in refs:  # all references resolve inside the same file
            assert ref.startswith("#/$defs/") and ref.split("/")[-1] in doc.get("$defs", {}), (f.name, ref)


def test_openapi_components_are_contract_models():
    names = set(contracts.generate_openapi()["components"]["schemas"])
    # FastAPI's implicit validation-error models are replaced by the shared ones
    assert "HTTPValidationError" not in names and "ValidationError" not in names
    assert {"ErrorResponse", "RequestValidationErrorResponse"} <= names
    assert not [n for n in names if n.endswith(("-Input", "-Output"))], "request/response schema split"


def test_operation_ids_are_unique_handler_names():
    doc = contracts.generate_openapi()
    ids = [op["operationId"] for ops in doc["paths"].values() for op in ops.values()]
    assert len(ids) == len(set(ids))
    assert set(ids) == {r.name for r in main.app.routes if isinstance(r, APIRoute) and r.include_in_schema}


# ----------------------------------------------------------------------------- 2. routes
def _routes() -> list[APIRoute]:
    return [r for r in main.app.routes if isinstance(r, APIRoute) and r.include_in_schema]


def test_every_route_declares_a_response_contract():
    for r in _routes():
        binary = r.response_class in (Response, FileResponse)
        assert r.response_model is not None or binary, f"{r.path} has no response model"
        if binary:
            assert 200 in r.responses and "content" in r.responses[200], f"{r.path}: binary content undocumented"


def test_documented_errors_use_shared_error_models():
    doc = contracts.generate_openapi()
    allowed = {"#/components/schemas/ErrorResponse", "#/components/schemas/RequestValidationErrorResponse"}
    for path, ops in doc["paths"].items():
        for method, op in ops.items():
            has_params = bool(op.get("parameters") or op.get("requestBody"))
            assert ("422" in op["responses"]) == has_params, f"{method} {path}: 422 documentation"
            for code, resp in op["responses"].items():
                if code.startswith(("4", "5")):
                    schema = resp["content"]["application/json"]["schema"]
                    refs = {schema["$ref"]} if "$ref" in schema else {s["$ref"] for s in schema["anyOf"]}
                    assert refs <= allowed, f"{method} {path} {code}: {refs}"


def test_existing_endpoints_preserved():
    paths = {(m, r.path) for r in _routes() for m in r.methods}
    expected = {
        ("GET", "/api/health"), ("GET", "/api/agents"), ("GET", "/api/datasets"),
        ("GET", "/api/datasets/{dataset_id}"), ("POST", "/api/datasets/demo/reset"), ("GET", "/api/overview"),
        ("POST", "/api/missions"), ("GET", "/api/missions"), ("GET", "/api/missions/{mission_id}"),
        ("POST", "/api/missions/interpret"), ("POST", "/api/missions/review"),
        ("POST", "/api/missions/reviewed"),
        ("GET", "/api/missions/{mission_id}/trace"), ("GET", "/api/plans/{plan_id}"),
        ("POST", "/api/plans/{plan_id}/decision"), ("POST", "/api/plans/{plan_id}/execute"),
        ("GET", "/api/executions"), ("GET", "/api/audit"), ("GET", "/api/plans/{plan_id}/report.{fmt}"),
        ("GET", "/api/docs/technical-description.pdf"),
        ("POST", "/api/datasets"), ("POST", "/api/datasets/import"), ("GET", "/api/datasets/{dataset_id}/workbook.xlsx"),
    }
    assert paths == expected


# ----------------------------------------------------------------------------- 3. enums match the backend
def test_enums_match_backend_sources():
    assert list(sc.AgentName.__args__) == AGENT_NAMES  # same names, same pipeline order
    assert _literal_values(sc.SolverStatus) == set(SOLVER_STATUS.values())
    assert _literal_values(sc.AgentRunStatus) == {v for k, v in vars(AgentStatus).items() if k.isupper()}


def test_audit_event_enum_covers_every_emitted_event():
    emitted: set[str] = set()
    for f in (ROOT / "backend").rglob("*.py"):
        if ".venv" in f.parts:
            continue
        text = f.read_text(encoding="utf-8")
        emitted |= set(re.findall(r'audit\(\s*s,\s*[^,]+,\s*"([A-Z_]+)"', text))
        if 'f"PLAN_{plan.status}"' in text:  # approval_controller: APPROVED / REJECTED
            emitted |= {"PLAN_APPROVED", "PLAN_REJECTED"}
    assert emitted, "audit call pattern not found"
    assert emitted <= _literal_values(sc.AuditEvent), emitted - _literal_values(sc.AuditEvent)


# ----------------------------------------------------------------------------- 4. live backward compatibility
def test_post_responses_unchanged(world):
    check_same(sc.Mission, *world["create"])
    check_same(sc.Mission, *world["create_b"])
    check_same(sc.Mission, *world["create_c"])
    check_same(sc.DecisionResponse, *world["modify_invalid"])
    check_same(sc.DecisionResponse, *world["modify_valid"])
    check_same(sc.DecisionResponse, *world["approve"])
    check_same(sc.DecisionResponse, *world["reject"])
    check_same(sc.ExecuteResponse, *world["execute"])
    assert world["approve"][0]["plan_status"] == "APPROVED" and world["reject"][0]["plan_status"] == "REJECTED"
    assert world["create_c"][0]["status"] in ("INFEASIBLE", "NO_SOLUTION")


def test_get_responses_unchanged(api_client, world):
    ids = world["ids"]
    with SessionLocal() as s:
        cases = [
            (sc.HealthResponse, "/api/health", main.health()),
            (list[sc.AgentInfo], "/api/agents", main.agents()),
            (list[sc.DatasetSummary], "/api/datasets", main.list_datasets(s)),
            (sc.DatasetDetail, f"/api/datasets/{main.DEMO_ID}", main.get_dataset(main.DEMO_ID, s)),
            (sc.Overview, "/api/overview", main.overview(s)),
            (list[sc.Mission], "/api/missions", main.list_missions(s)),
            (list[sc.ExecutionRecord], "/api/executions", main.executions(s)),
            (list[sc.AuditEntry], "/api/audit", main.audit_log(200, None, s)),
            (list[sc.AuditEntry], f"/api/audit?mission_id={ids['mission_a']}&limit=2000",
             main.audit_log(2000, ids["mission_a"], s)),
        ]
        for key in ("mission_a", "mission_b", "mission_c"):
            cases.append((sc.MissionDetail, f"/api/missions/{ids[key]}", main.get_mission(ids[key], s)))
            cases.append((sc.MissionTrace, f"/api/missions/{ids[key]}/trace", main.mission_trace(ids[key], s)))
        for key in ("plan_opt", "plan_invalid", "plan_exec", "plan_rejected"):
            cases.append((sc.PlanDetail, f"/api/plans/{ids[key]}", main.get_plan(ids[key], s)))
        # baseline plans, including the unvalidated baseline of the infeasible mission
        for key in ("mission_a", "mission_c"):
            base = main.get_mission(ids[key], s)["baseline_plan_id"]
            if base:
                cases.append((sc.PlanDetail, f"/api/plans/{base}", main.get_plan(base, s)))
        for model, url, raw in cases:
            r = api_client.get(url)
            assert r.status_code == 200, (url, r.text)
            check_same(model, r.json(), raw)
    r = api_client.post("/api/datasets/demo/reset")
    check_same(sc.DatasetResetResponse, r.json(), {"status": "reloaded", "dataset_id": main.DEMO_ID})


def test_binary_endpoints_unchanged(api_client, world):
    pid = world["ids"]["plan_exec"]
    for fmt, magic in (("pdf", b"%PDF"), ("xlsx", b"PK"), ("csv", b"# OPTIFACT")):
        r = api_client.get(f"/api/plans/{pid}/report.{fmt}")
        assert r.status_code == 200 and r.content.startswith(magic)


# ----------------------------------------------------------------------------- errors
def test_error_responses_match_error_models(api_client, world):
    ids = world["ids"]
    cases = [
        (api_client.get("/api/plans/PLN-0000000000"), 404, sc.ErrorResponse),
        (api_client.get("/api/missions/MSN-0000000000"), 404, sc.ErrorResponse),
        (api_client.get("/api/missions/MSN-0000000000/trace"), 404, sc.ErrorResponse),
        (api_client.get("/api/datasets/nope"), 404, sc.ErrorResponse),
        (api_client.post("/api/missions", json={"dataset_id": "nope", "run_async": False}), 404, sc.ErrorResponse),
        (api_client.post(f"/api/plans/{ids['plan_exec']}/execute", json={"actor": "x"}), 409, sc.ErrorResponse),
        (api_client.post(f"/api/plans/{ids['plan_rejected']}/decision",
                     json={"action": "APPROVE", "reviewer": "x"}), 409, sc.ErrorResponse),
        (api_client.post(f"/api/plans/{ids['plan_exec']}/decision",
                     json={"action": "REJECT", "reviewer": "x", "comment": ""}), 409, sc.ErrorResponse),
        (api_client.post("/api/plans/PLN-0000000000/decision", json={"action": "APPROVE", "reviewer": "x"}),
         404, sc.ErrorResponse),
        (api_client.post(f"/api/plans/{ids['plan_opt']}/decision", json={"action": "NOPE", "reviewer": "x"}),
         422, sc.RequestValidationErrorResponse),
        (api_client.post("/api/missions", json={"time_limit_s": 0}), 422, sc.RequestValidationErrorResponse),
        (api_client.get(f"/api/plans/{ids['plan_exec']}/report.doc"), 422, sc.RequestValidationErrorResponse),
        (api_client.get("/api/audit?limit=abc"), 422, sc.RequestValidationErrorResponse),
    ]
    for resp, code, model in cases:
        assert resp.status_code == code, (resp.request.url, resp.text)
        _collect(model.model_validate(resp.json()))


@pytest.fixture()
def failing_client():
    """Client that returns 500 responses instead of re-raising server exceptions into the test."""
    from fastapi.testclient import TestClient

    with TestClient(main.app, raise_server_exceptions=False) as c:
        yield c


SECRET = "postgres://admin:hunter2@db.internal/optifact"
REF_RE = re.compile(r"^Internal server error \(reference ERR-[0-9a-f]{12}\)\.$")


@pytest.mark.parametrize("target, url", [
    ("llm_status", "/api/health"),                                  # failure inside a dependency call
    ("build_problem", "/api/datasets/demo-plastics-plant"),          # failure inside domain computation
])
def test_unhandled_exception_returns_error_response(failing_client, monkeypatch, caplog, target, url):
    def boom(*_a, **_k):  # noqa: ANN002, ANN003, ANN202
        raise RuntimeError(f"cannot connect to {SECRET}")

    monkeypatch.setattr(main, target, boom)
    with caplog.at_level("ERROR", logger="optifact.api"):
        r = failing_client.get(url)
    assert r.status_code == 500
    assert r.headers["content-type"].startswith("application/json")
    err = sc.ErrorResponse.model_validate(r.json())
    _collect(err)
    assert REF_RE.match(err.detail), err.detail
    for leak in ("hunter2", "postgres://", "RuntimeError", "Traceback", "File \"", ".py"):
        assert leak not in r.text, f"500 body leaks {leak!r}"
    # the reference correlates the client error with the full server-side log record
    ref = err.detail.split("reference ")[1].rstrip(").")
    rec = next(x for x in caplog.records if ref in x.getMessage())
    assert rec.exc_info and "hunter2" in str(rec.exc_info[1])
    logged = logging.Formatter().format(rec)  # what a log handler writes: message + full traceback
    assert ref in logged and "Traceback (most recent call last)" in logged and "in boom" in logged


def test_unhandled_error_references_are_unique(failing_client, monkeypatch):
    monkeypatch.setattr(main, "llm_status", lambda: 1 / 0)
    a, b = (failing_client.get("/api/health").json()["detail"] for _ in range(2))
    assert a != b and REF_RE.match(a) and REF_RE.match(b)


def test_handled_500_keeps_existing_detail(api_client, pending_plan, monkeypatch):
    """Approval-workflow failures were already mapped to HTTPException(500, <summary>): unchanged."""
    def boom(*_a, **_k):  # noqa: ANN002, ANN003, ANN202
        raise RuntimeError("evaluation backend unavailable")

    plan = api_client.get(f"/api/plans/{pending_plan}").json()["plan"]
    op_id, (machine, slot) = next(iter(plan["assignment"].items()))
    monkeypatch.setattr(approval_controller, "run_isolated", boom)
    r = api_client.post(f"/api/plans/{pending_plan}/decision", json={
        "action": "MODIFY", "reviewer": "contract", "comment": "x",
        "modifications": [{"op_id": op_id, "machine_id": machine, "start_hour": slot * 0.25}]})
    assert r.status_code == 500
    err = sc.ErrorResponse.model_validate(r.json())
    assert err.detail == "RuntimeError: evaluation backend unavailable"  # pre-existing detail format
    assert "Traceback" not in r.text
    assert api_client.get(f"/api/plans/{pending_plan}").json()["plan"]["status"] == "PENDING_APPROVAL"


def test_framework_http_errors_keep_their_bodies(api_client):
    """Starlette/FastAPI HTTPExceptions are not touched by the catch-all handler.
    (Unknown GET paths are not used here: when frontend/dist exists the SPA route answers them.)"""
    r = api_client.delete("/api/health")
    assert (r.status_code, r.json()) == (405, {"detail": "Method Not Allowed"})
    r = api_client.post("/api/no-such-endpoint", json={})
    assert r.status_code in (404, 405) and set(r.json()) == {"detail"} and isinstance(r.json()["detail"], str)


ORIGIN = "http://localhost:5173"  # first default entry of settings.cors_origins


def test_cors_headers_on_handled_errors_but_not_on_unhandled_500(api_client, failing_client, monkeypatch):
    """Documented limitation (contracts/README.md): the catch-all 500 is produced by Starlette's
    outermost ServerErrorMiddleware, outside CORSMiddleware, so it carries no CORS headers.
    The bundled UI is same-origin (Vite proxy / backend-served build), so it can still read it."""
    r = api_client.get("/api/plans/PLN-0000000000", headers={"Origin": ORIGIN})
    assert r.status_code == 404 and r.headers.get("access-control-allow-origin") == ORIGIN
    monkeypatch.setattr(main, "llm_status", lambda: 1 / 0)
    r = failing_client.get("/api/health", headers={"Origin": ORIGIN})
    assert r.status_code == 500 and REF_RE.match(r.json()["detail"])
    assert "access-control-allow-origin" not in r.headers


def test_every_operation_documents_500_with_error_response():
    doc = contracts.generate_openapi()
    for path, ops in doc["paths"].items():
        for method, op in ops.items():
            schema = op["responses"]["500"]["content"]["application/json"]["schema"]
            assert schema == {"$ref": "#/components/schemas/ErrorResponse"}, (method, path)


def test_business_rule_422_uses_string_detail(api_client, pending_plan):
    """REJECT without a reason is a business-rule 422 (string detail), distinct from schema 422s."""
    pid = pending_plan
    r = api_client.post(f"/api/plans/{pid}/decision", json={"action": "REJECT", "reviewer": "x", "comment": " "})
    assert r.status_code == 422
    parsed = TypeAdapter(sc.UnprocessableResponse).validate_python(r.json())
    assert isinstance(parsed, sc.ErrorResponse)
    _collect(parsed)


# ----------------------------------------------------------------------------- models not reachable with demo data
def test_co2e_estimate_model(demo_ds):
    """CO2e is only emitted with a documented factor (never in the demo data)."""
    import copy

    from core.problem import build_problem
    from optimization.baseline import edd_baseline
    from optimization.evaluator import evaluate

    ds = copy.deepcopy(demo_ds)
    ds.info.grid_emission_factor_kg_per_kwh = 0.5
    ds.info.emission_factor_source = "test fixture factor (not a real grid factor)"
    p = build_problem(ds)
    _, kpis = evaluate(p, edd_baseline(p)["assignment"])
    k = sc.Kpis.model_validate(kpis)
    assert isinstance(k.co2e, sc.Co2eEstimate)
    _collect(k)


def test_llm_status_probed_model(monkeypatch):
    """Shape returned by agents.llm.llm_status() when Ollama answers (not reachable in tests)."""
    import httpx

    from agents import llm

    class _Resp:
        def raise_for_status(self) -> None: ...
        def json(self) -> dict:
            return {"models": [{"name": llm.settings.ollama_model}, {"name": "llama3:8b"}]}

    monkeypatch.setattr(llm.settings, "llm_mode", "auto")
    monkeypatch.setattr(httpx, "get", lambda *a, **k: _Resp())
    status = llm.llm_status()
    parsed = TypeAdapter(sc.LlmStatus).validate_python(status)
    assert isinstance(parsed, sc.LlmStatusProbed) and parsed.available
    assert parsed.model_dump(mode="json") == status
    _collect(parsed)
    monkeypatch.setattr(llm.settings, "llm_mode", "off")
    assert isinstance(TypeAdapter(sc.LlmStatus).validate_python(llm.llm_status()), sc.LlmStatusBasic)


# ----------------------------------------------------------------------------- 5. every response model is tested
def _response_models() -> set[type]:
    return {c for c in vars(sc).values()
            if isinstance(c, type) and issubclass(c, BaseModel) and c.__module__ == sc.__name__
            and c is not sc.Strict and c not in REQUEST_ONLY}


def test_dataset_created_response(api_client):
    detail = api_client.get(f"/api/datasets/{main.DEMO_ID}").json()
    detail.pop("derived")
    r = api_client.post("/api/datasets", json={"dataset": detail, "created_by": "contract test"})
    assert r.status_code == 201, r.text
    _collect(sc.DatasetCreated.model_validate(r.json()))
    assert r.json()["dataset"]["id"] != main.DEMO_ID


def test_every_response_model_was_exercised_with_live_data(api_client, world):
    # depends on the tests above having populated SEEN (pytest runs a module top to bottom)
    missing = sorted(c.__name__ for c in _response_models() - set(SEEN))
    assert not missing, f"response models never validated against real backend output: {missing}"


def test_every_response_model_rejects_unknown_fields_and_round_trips():
    for cls in sorted(_response_models(), key=lambda c: c.__name__):
        inst = SEEN[cls][0]
        data = inst.model_dump(mode="json", exclude_unset=True)
        assert cls.model_validate(data).model_dump(mode="json", exclude_unset=True) == data, cls.__name__
        if cls.model_config.get("extra") == "forbid":
            with pytest.raises(ValidationError):
                cls.model_validate({**data, "unexpected_field": 1})


def test_enums_reject_unknown_values():
    plan = SEEN[sc.Plan][0].model_dump(mode="json")
    for field, bad in (("status", "BOGUS"), ("kind", "DRAFT")):
        with pytest.raises(ValidationError):
            sc.Plan.model_validate({**plan, field: bad})
    mission = SEEN[sc.Mission][0].model_dump(mode="json")
    with pytest.raises(ValidationError):
        sc.Mission.model_validate({**mission, "status": "DONE"})
    with pytest.raises(ValidationError):
        sc.Mission.model_validate({**mission, "id": "not-an-id"})
    entry = SEEN[sc.AuditEntry][0].model_dump(mode="json")
    with pytest.raises(ValidationError):
        sc.AuditEntry.model_validate({**entry, "event": "SOMETHING_ELSE"})


def test_nullability_is_explicit():
    """Nullable fields are required-and-nullable, never silently optional."""
    for name in ("parent_id", "solver", "explanation"):
        assert name in sc.Plan.model_json_schema()["required"]
    kpi = sc.KpiSummary.model_json_schema()
    assert "co2e" in kpi["required"]
    assert {"type": "null"} in kpi["properties"]["co2e"]["anyOf"]
