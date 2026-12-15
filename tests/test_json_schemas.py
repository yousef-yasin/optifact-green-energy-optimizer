"""Validate real API traffic against the COMMITTED JSON Schema files in contracts/schemas/.

This is independent of Pydantic: it uses the `jsonschema` reference implementation
(draft 2020-12) on the exported files exactly as other teams consume them.
Success cases use live responses; failure cases are minimal mutations of live data.
"""
from __future__ import annotations

import copy
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import pytest
from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as JsonSchemaError

from app import schemas as sc

SCHEMAS_DIR = Path(__file__).resolve().parents[1] / "contracts" / "schemas"


def _load_validators() -> dict[str, Draft202012Validator]:
    out = {}
    for f in sorted(SCHEMAS_DIR.glob("*.schema.json")):
        schema = json.loads(f.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)  # the file itself is a valid 2020-12 schema
        out[f.name[: -len(".schema.json")]] = Draft202012Validator(schema)
    return out


VALIDATORS = _load_validators()


def _errors(name: str, instance: Any) -> list[JsonSchemaError]:
    return list(VALIDATORS[name].iter_errors(instance))


def _keywords(errors: list[JsonSchemaError]) -> set[str]:
    """Validator keywords of all errors, including those nested inside anyOf/oneOf branches."""
    def walk(es: Any) -> Iterator[str]:
        for e in es:
            yield str(e.validator)
            yield from walk(e.context or [])
    return set(walk(errors))


# ----------------------------------------------------------------------------- live traffic
@pytest.fixture(scope="module")
def live(api_client, world) -> list[tuple[str, str, Any]]:
    """(schema name, description, instance) for real responses and the real request bodies sent."""
    ids = world["ids"]
    get = lambda url: api_client.get(url).json()  # noqa: E731
    cases: list[tuple[str, str, Any]] = []

    def add(name: str, what: str, inst: Any) -> None:
        cases.append((name, what, inst))

    health = get("/api/health")
    add("HealthResponse", "GET /api/health", health)
    add("LlmStatus", "health.llm", health["llm"])
    for a in get("/api/agents"):
        add("AgentInfo", "GET /api/agents[]", a)
    for d in get("/api/datasets"):
        add("DatasetSummary", "GET /api/datasets[]", d)
    ds = get("/api/datasets/demo-plastics-plant")
    add("DatasetDetail", "GET /api/datasets/{id}", ds)
    add("FactoryInfo", "dataset.info", ds["info"])
    text_request = {"request": "Produce 500 units and reduce energy"}
    add("MissionText", "interpret request", text_request)
    add("MissionDraft", "interpret response", api_client.post("/api/missions/interpret", json=text_request).json())
    reviewed = {"name": "review", "dataset_id": ds["info"]["id"],
                "order_ids": [o["id"] for o in ds["orders"]],
                "horizon_hours": ds["info"]["horizon_hours"],
                "weights": {"energy": 5, "cost": 5, "waste": 5, "peak": 3}}
    add("ReviewedMission", "review request", reviewed)
    add("MissionCompatibility", "review response", api_client.post("/api/missions/review", json=reviewed).json())

    ov = get("/api/overview")
    add("Overview", "GET /api/overview", ov)
    add("FactoryInfo", "overview.factory", ov["factory"])
    assert ov["latest_plan"], "expected a latest plan from the shared missions"
    add("KpiSummary", "overview.latest_plan.kpis", ov["latest_plan"]["kpis"])

    for m in get("/api/missions"):
        add("Mission", "GET /api/missions[]", m)
        add("StoredMissionConfig", "mission.config", m["config"])
        add("Weights", "mission.config.weights", m["config"]["weights"])
        add("Scenario", "mission.config.scenario", m["config"]["scenario"])
    for key in ("mission_a", "mission_b", "mission_c"):
        md = get(f"/api/missions/{ids[key]}")
        add("MissionDetail", f"GET /api/missions/{{{key}}}", md)
        tr = get(f"/api/missions/{ids[key]}/trace")
        add("MissionTrace", f"GET /api/missions/{{{key}}}/trace", tr)
        for run in tr["runs"]:
            add("AgentRunTrace", f"{key} trace run {run['agent']}", run)
        if md["baseline_plan_id"]:
            add("PlanDetail", f"baseline plan of {key}", get(f"/api/plans/{md['baseline_plan_id']}"))

    for key in ("plan_opt", "plan_invalid", "plan_exec", "plan_rejected"):
        pd = get(f"/api/plans/{ids[key]}")
        add("PlanDetail", f"GET /api/plans/{{{key}}}", pd)
        p = pd["plan"]
        add("Plan", f"{key}.plan", p)
        add("Kpis", f"{key}.kpis", p["kpis"])
        add("Schedule", f"{key}.schedule", p["schedule"])
        add("PlanValidation", f"{key}.validation", p["validation"])
        add("SolverResult", f"{key}.solver", p["solver"])
        add("PlanExplanation", f"{key}.explanation", p["explanation"])
        if p["explanation"]["comparison"]:
            add("Comparison", f"{key}.explanation.comparison", p["explanation"]["comparison"])

    for key in ("create", "create_b", "create_c"):
        add("Mission", f"POST /api/missions ({key})", world[key][0])
    for key in ("modify_invalid", "modify_valid", "approve", "reject"):
        add("DecisionResponse", f"POST decision ({key})", world[key][0])
    add("ExecuteResponse", "POST execute", world["execute"][0])
    for e in get("/api/executions"):
        add("ExecutionRecord", "GET /api/executions[]", e)
    for a in get("/api/audit?limit=2000"):
        add("AuditEntry", "GET /api/audit[]", a)
    add("DatasetResetResponse", "POST /api/datasets/demo/reset", api_client.post("/api/datasets/demo/reset").json())

    # errors
    add("ErrorResponse", "404", get("/api/plans/PLN-0000000000"))
    add("ErrorResponse", "409", api_client.post(f"/api/plans/{ids['plan_exec']}/execute", json={"actor": "x"}).json())
    add("RequestValidationErrorResponse", "422",
        api_client.post("/api/plans/PLN-0000000000/decision", json={"action": "NOPE", "reviewer": ""}).json())
    add("RequestValidationErrorResponse", "422 missing fields",
        api_client.post("/api/plans/PLN-0000000000/decision", json={}).json())

    # request bodies exactly as sent by the shared missions (see conftest.world)
    add("MissionCreate", "request", {"run_async": False, "time_limit_s": 25, "name": "contract mission A",
                                      "created_by": "contract-test"})
    add("MissionCreate", "request", {"run_async": False, "time_limit_s": 25, "name": "x",
                                      "scenario": {"deadline_shift_hours": -26}})
    mod = {"op_id": "SO-104/FORM", "machine_id": "IM-02", "start_hour": 33}
    add("Modification", "request", mod)
    add("DecisionIn", "request", {"action": "MODIFY", "reviewer": "contract", "comment": "c", "modifications": [mod]})
    add("DecisionIn", "request", {"action": "APPROVE", "reviewer": "contract", "comment": "ok"})
    add("ExecuteIn", "request", {"actor": "contract"})
    return cases


def test_exported_schemas_exist():
    assert len(VALIDATORS) >= 30


def test_live_traffic_validates_against_committed_schemas(live):
    failures = []
    for name, what, inst in live:
        for e in _errors(name, inst):
            failures.append(f"{name} <- {what}: {e.json_path}: {e.message[:200]}")
    assert not failures, "\n".join(failures[:30])


def test_every_exported_schema_is_exercised_by_live_traffic(live):
    used = {name for name, _, _ in live}
    assert used == set(VALIDATORS), f"schemas never validated against real traffic: {set(VALIDATORS) - used}"


def test_unvalidated_baseline_matches_schema(live):
    """The infeasible mission's baseline is stored with validation == {} (NotValidated variant)."""
    empties = [inst for name, what, inst in live if name == "PlanDetail" and inst["plan"]["validation"] == {}]
    assert empties, "expected the infeasible mission to have an unvalidated baseline"
    assert _errors("PlanDetail", empties[0]) == []
    assert _keywords(_errors("PlanValidation", {})) == {"required"}  # but {} is not a PlanValidation


# ----------------------------------------------------------------------------- failure cases
def _first(live: list, name: str, pred=lambda x: True) -> Any:  # noqa: ANN001
    return copy.deepcopy(next(inst for n, _, inst in live if n == name and pred(inst)))


def _set(path: list, value: Any):  # noqa: ANN202
    def f(doc: Any) -> Any:
        tgt = doc
        for k in path[:-1]:
            tgt = tgt[k]
        tgt[path[-1]] = value
        return doc
    return f


def _del(path: list):  # noqa: ANN202
    def f(doc: Any) -> Any:
        tgt = doc
        for k in path[:-1]:
            tgt = tgt[k]
        del tgt[path[-1]]
        return doc
    return f


FAILURES = [
    # (schema, source schema in live data, mutation, expected keyword)
    ("Plan", "Plan", _set(["unexpected_field"], 1), "additionalProperties"),
    ("Plan", "Plan", _set(["status"], "BOGUS"), "enum"),
    ("Plan", "Plan", _set(["kind"], "DRAFT"), "enum"),
    ("Plan", "Plan", _del(["kpis"]), "required"),
    ("Plan", "Plan", _set(["id"], "plan-1"), "pattern"),
    ("Plan", "Plan", _set(["created_at"], 12345), "type"),
    ("Plan", "Plan", _set(["validation", "checks", 0, "passed"], "yes"), "type"),
    ("Kpis", "Kpis", _set(["total_kwh"], "8958.75"), "type"),
    ("Kpis", "Kpis", _del(["co2e"]), "required"),  # nullable fields are still required
    ("Kpis", "Kpis", _set(["hourly_profile", 0, "band"], "NIGHT"), "enum"),
    ("KpiSummary", "Kpis", lambda d: d, "additionalProperties"),  # full Kpis carries hourly_profile
    ("Schedule", "Schedule", _set(["operations", 0, "start"], 1.5), "type"),
    ("Schedule", "Schedule", _set(["operations", 0, "stage"], "PACKING"), "enum"),
    ("SolverResult", "SolverResult", _set(["status"], "SOLVED"), "enum"),
    ("Mission", "Mission", _set(["current_agent"], "Rogue Agent"), "enum"),
    ("Mission", "Mission", _set(["config", "weights", "cost"], 11), "maximum"),
    ("MissionTrace", "MissionTrace", _set(["runs", 0, "status"], "DONE"), "enum"),
    ("AuditEntry", "AuditEntry", _set(["event"], "SOMETHING_ELSE"), "enum"),
    ("DecisionResponse", "DecisionResponse", _set(["plan_status"], "EXECUTED"), "enum"),
    ("ExecuteResponse", "ExecuteResponse", _set(["dispatched_operations"], -1.5), "type"),
    ("HealthResponse", "HealthResponse", _set(["status"], "degraded"), "const"),
    ("ErrorResponse", "ErrorResponse", _set(["detail"], ["not", "a", "string"]), "type"),
    ("ErrorResponse", "RequestValidationErrorResponse", lambda d: d, "type"),
    ("ErrorResponse", "ErrorResponse", _set(["trace"], "Traceback ..."), "additionalProperties"),
    ("DecisionIn", "DecisionIn", _set(["action"], "NOPE"), "enum"),
    ("DecisionIn", "DecisionIn", _set(["reviewer"], ""), "minLength"),
    ("MissionCreate", "MissionCreate", _set(["time_limit_s"], 0), "minimum"),
    ("Modification", "Modification", _set(["start_hour"], -1), "minimum"),
    ("ExecuteIn", "ExecuteIn", _del(["actor"]), "required"),
    # timestamps: only the exact datetime.isoformat() shapes the backend writes
    ("Plan", "Plan", _set(["created_at"], "2026-12-03T14:30:51Z"), "pattern"),  # UTC stamps carry no offset
    ("Plan", "Plan", _set(["created_at"], "2026-12-03 14:30:51"), "pattern"),
    ("AuditEntry", "AuditEntry", _set(["ts"], "2026-12-03T14:30:51.123"), "pattern"),
    ("AuditEntry", "AuditEntry", _set(["ts"], "2026-12-03"), "pattern"),
    ("FactoryInfo", "FactoryInfo", _set(["horizon_start"], "05/01/2026 00:00"), "pattern"),
    # fields with defaults are always serialised, hence required
    ("FactoryInfo", "FactoryInfo", _del(["currency"]), "required"),
    ("FactoryInfo", "FactoryInfo", _del(["grid_emission_factor_kg_per_kwh"]), "required"),
    ("DatasetDetail", "DatasetDetail", _del(["downtimes"]), "required"),
    ("DatasetDetail", "DatasetDetail", _del(["machines", 0, "initial_product_id"]), "required"),
    ("DatasetDetail", "DatasetDetail", _set(["info", "unexpected_field"], 1), "additionalProperties"),
    ("Mission", "Mission", _del(["config", "weights", "peak"]), "required"),
    ("Mission", "Mission", _set(["config", "unexpected_field"], 1), "additionalProperties"),
    ("StoredMissionConfig", "StoredMissionConfig", _del(["time_limit_s"]), "required"),
    ("RequestValidationErrorResponse", "RequestValidationErrorResponse", _del(["detail", 0, "input"]), "required"),
]


@pytest.mark.parametrize("schema, source, mutate, keyword", FAILURES,
                         ids=[f"{s}-{k}-{i}" for i, (s, _, _, k) in enumerate(FAILURES)])
def test_invalid_payloads_are_rejected(live, schema, source, mutate, keyword):
    pred = (lambda d: "plan_status" in d) if source == "DecisionResponse" else (lambda d: True)
    instance = mutate(_first(live, source, pred))
    errors = _errors(schema, instance)
    assert errors, f"{schema} accepted an invalid payload"
    assert keyword in _keywords(errors), (keyword, [e.message[:120] for e in errors])


def test_assignment_tuple_shape_is_enforced(live):
    plan = _first(live, "Plan")
    op = next(iter(plan["assignment"]))
    for bad, keyword in (([*plan["assignment"][op], 9], "maxItems"), ([plan["assignment"][op][0]], "minItems"),
                         ([5, "IM-01"], "type")):
        plan["assignment"][op] = bad
        assert keyword in _keywords(_errors("Plan", plan)), bad


def test_union_variants_do_not_mix(live):
    """A MODIFY result with an APPROVE-only field matches no DecisionResponse variant."""
    modify = _first(live, "DecisionResponse", lambda d: "new_plan_id" in d)
    assert _errors("DecisionResponse", modify) == []
    errors = _errors("DecisionResponse", {**modify, "mission_status": "APPROVED"})
    assert errors and "anyOf" in _keywords(errors)


# ----------------------------------------------------------------------------- timestamps
UTC_FIELDS = {"created_at", "updated_at", "ts", "started_at", "finished_at"}
UTC_RE = re.compile(sc.UTC_TIMESTAMP_PATTERN)
PLANT_RE = re.compile(sc.PLANT_DATETIME_PATTERN)


def _walk(doc: Any, key: str | None = None) -> Iterator[tuple[str | None, Any]]:
    yield key, doc
    if isinstance(doc, dict):
        for k, v in doc.items():
            yield from _walk(v, k)
    elif isinstance(doc, list):
        for v in doc:
            yield from _walk(v, key)


def _timestamps(live: list) -> tuple[list[str], list[str]]:
    utc, plant = [], []
    for _, _, inst in live:
        for k, v in _walk(inst):
            if k in UTC_FIELDS and v is not None:
                utc.append(v)
            elif k == "horizon_start" or (k in ("start", "end") and isinstance(v, str)):
                plant.append(v)
    return utc, plant


def test_live_timestamps_are_exactly_what_the_schema_describes(live):
    utc, plant = _timestamps(live)
    assert len(utc) > 50 and len(plant) > 10, (len(utc), len(plant))  # created_at, ts, dispatch start/end ...
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    for v in utc:
        assert isinstance(v, str) and UTC_RE.match(v), v
        parsed = datetime.fromisoformat(v)
        assert parsed.tzinfo is None and parsed.isoformat() == v, v  # naive, exact isoformat() shape
        assert now - timedelta(hours=2) < parsed <= now + timedelta(minutes=1), v  # really UTC, not local time
    for v in plant:
        assert isinstance(v, str) and PLANT_RE.match(v), v
        assert datetime.fromisoformat(v).isoformat() == v, v
        assert datetime.fromisoformat(v).tzinfo is None, v  # bundled dataset: naive plant time
    assert any("." in v for v in utc) and any(UTC_RE.match(v) and "." not in v for v in utc + plant)


def test_timestamp_patterns_accept_every_isoformat_shape():
    """Microseconds appear only when non-zero; plant time keeps the dataset's offset if it has one."""
    for dt in (datetime(2026, 12, 3, 14, 30, 51), datetime(2026, 12, 3, 14, 30, 51, 123400),
               datetime(2026, 12, 3, 14, 30, 51, 1)):
        assert UTC_RE.match(dt.isoformat()) and PLANT_RE.match(dt.isoformat())
    aware = datetime(2026, 1, 5, tzinfo=timezone(timedelta(hours=3)))
    assert not UTC_RE.match(aware.isoformat()) and PLANT_RE.match(aware.isoformat())
    info = {**_dataset_info(), "horizon_start": aware.isoformat()}
    served = sc.FactoryInfo.model_validate(info).model_dump(mode="json")["horizon_start"]
    assert PLANT_RE.match(served) and _errors("FactoryInfo", {**info, "horizon_start": served}) == []
    utc_horizon = sc.FactoryInfo.model_validate({**info, "horizon_start": "2026-01-05T00:00:00+00:00"})
    assert PLANT_RE.match(utc_horizon.model_dump(mode="json")["horizon_start"])  # serialised as ...Z


def _dataset_info() -> dict[str, Any]:
    path = Path(__file__).resolve().parents[1] / "datasets" / "demo_factory" / "factory.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _schema_nodes(doc: Any) -> Iterator[tuple[str, dict]]:
    for k, v in _walk(doc):
        if isinstance(v, dict) and isinstance(v.get("properties"), dict):
            yield v.get("title", "?"), v


def test_committed_contracts_describe_timestamps_by_pattern_not_format():
    root = SCHEMAS_DIR.parent
    for f in [root / "openapi.json", *SCHEMAS_DIR.glob("*.schema.json")]:
        doc = json.loads(f.read_text(encoding="utf-8"))
        assert '"date-time"' not in json.dumps(doc), f"{f.name}: format date-time claims an RFC 3339 offset"
        for title, node in _schema_nodes(doc):
            for name, prop in node["properties"].items():
                if name in UTC_FIELDS:
                    patterns = {b.get("pattern") for b in prop.get("anyOf", [prop])}  # nullable -> anyOf
                    assert sc.UTC_TIMESTAMP_PATTERN in patterns, (f.name, title, name)
                if name == "horizon_start":
                    assert prop["pattern"] == sc.PLANT_DATETIME_PATTERN, (f.name, title)


# ----------------------------------------------------------------------------- required fields
REQUEST_MODELS = {"MissionCreate", "DecisionIn", "ExecuteIn", "Modification", "Weights", "Scenario",
                  "ReviewedMission", "ReviewedWeights", "ReviewedScenario", "MissionText", "OrderWindow",
                  "DatasetIn", "Body_import_dataset"}
#: The only genuinely optional response key: FastAPI adds ``ctx`` only for some error types.
OPTIONAL_RESPONSE_KEYS = {("ValidationIssue", "ctx")}


def _optional(node: dict, title: str) -> set[str]:
    return {p for p in node["properties"] if p not in node.get("required", [])
            and (title, p) not in OPTIONAL_RESPONSE_KEYS}


def test_response_schemas_require_every_always_present_field():
    for f in SCHEMAS_DIR.glob("*.schema.json"):
        doc = json.loads(f.read_text(encoding="utf-8"))
        if doc["x-schema-mode"] != "serialization":
            continue
        for title, node in _schema_nodes(doc):
            assert not _optional(node, title), (f.name, title, _optional(node, title))
    components = json.loads((SCHEMAS_DIR.parent / "openapi.json").read_text(encoding="utf-8"))["components"]
    for name, node in components["schemas"].items():
        if name not in REQUEST_MODELS and "properties" in node:
            assert not _optional(node, name), (name, _optional(node, name))


def test_request_schemas_keep_defaulted_fields_optional():
    """Requests are unchanged: clients may still omit every field that has a server-side default."""
    assert VALIDATORS["MissionCreate"].schema.get("required", []) == []
    assert set(VALIDATORS["DecisionIn"].schema["required"]) == {"action", "reviewer"}
    assert VALIDATORS["Modification"].schema["required"] == ["op_id"]
    assert _errors("MissionCreate", {}) == [] and _errors("Weights", {}) == [] and _errors("Scenario", {}) == []


def test_validation_issue_ctx_is_optional_and_input_always_present(live):
    issues = [i for name, _, inst in live if name == "RequestValidationErrorResponse" for i in inst["detail"]]
    assert all("input" in i for i in issues)
    assert any("ctx" in i for i in issues) and any("ctx" not in i for i in issues)  # ctx is truly optional
