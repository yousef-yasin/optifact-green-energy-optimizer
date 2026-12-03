# OPTIFACT API contracts

The files in this folder are the **shared contract** between the backend, the
frontend and agent teams. They are generated from code and must never be
edited by hand.

| File | What it is |
|---|---|
| `openapi.json` | The FastAPI OpenAPI 3.1 document of every `/api` endpoint, including request bodies, response models and documented errors. |
| `schemas/<Name>.schema.json` | Standalone JSON Schemas (draft 2020-12) for the main request, response and error models. Each file is self-contained: every `$ref` points into its own `$defs`. |

**Source of truth:** `backend/app/schemas.py`. It holds the Pydantic models, enums, units and the `CONTRACT_MODELS` registry that controls which models are exported to `schemas/`. `backend/app/contracts.py` does the generation.

## Regenerate after changing the API

From the repo root (Windows):

```powershell
backend\.venv\Scripts\python.exe scripts\export_contracts.py
git diff contracts/        # review: this diff IS the API change
```

Commit the regenerated files together with the code change. Generation is pure and runs in memory. It does not touch the database, the LLM or the network.

## Verify (CI / before committing)

```powershell
backend\.venv\Scripts\python.exe scripts\export_contracts.py --check   # exit 1 on drift
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt   # once: adds jsonschema
backend\.venv\Scripts\python.exe -m pytest tests\test_contracts.py tests\test_json_schemas.py
```

`--check` reports three kinds of drift: an out-of-date file, a missing file, and a stale schema file for a model that is no longer exported.

`tests/test_contracts.py` verifies:

* the committed files match the code;
* every route declares a response model (or documented binary content) and the shared error models;
* **backward compatibility**: for every endpoint, the typed response is type-exact identical to the untyped dict the handler builds. No field is dropped, added, renamed or retyped, and `12` never becomes `12.0`;
* every response model is validated against real backend output, rejects unknown fields and round-trips;
* the enums match what the backend can emit (agent names, solver statuses, agent-run statuses, audit events);
* unhandled exceptions return `ErrorResponse` with an opaque reference and no internal details, and the existing handled 500 keeps its detail.

`tests/test_json_schemas.py` checks the **committed files** with the `jsonschema` reference implementation (draft 2020-12), independent of Pydantic:

* every `schemas/*.schema.json` file is a valid 2020-12 schema;
* real API responses, error bodies and request bodies validate against the file for their model, and every exported file is exercised;
* minimal mutations of real payloads are rejected: unknown fields, wrong enum values, missing required (including nullable and defaulted) fields, wrong types, id patterns, timestamp shapes, numeric bounds, tuple length, and mixed union variants;
* every real timestamp matches its exported pattern, is exactly what `datetime.isoformat()` writes, and UTC stamps really are UTC;
* response schemas list every property in `required` (the only exception is `ValidationIssue.ctx`), while request schemas keep defaulted fields optional.

## Generate frontend TypeScript types

The contract is designed for [`openapi-typescript`](https://openapi-ts.dev). It is not a project dependency yet, so the frontend is unchanged:

```powershell
cd frontend
npx openapi-typescript ..\contracts\openapi.json -o src\lib\api.generated.ts
```

Use it like this: `components["schemas"]["PlanDetail"]` and `paths["/api/plans/{plan_id}"]`. Operation ids are the backend handler names, for example `get_plan`, `decide` and `execute`.

**Verified** with openapi-typescript 7.13.0 and the frontend's TypeScript 5.6 in strict mode. The output compiles with no errors, all 17 operations get typed success and error bodies (including `500: ErrorResponse`), union results narrow with `"new_plan_id" in r`, and unknown enum values or extra fields are compile errors. The generated file is not committed: nothing in the frontend uses it yet.

When the frontend adopts it, expect these real discrepancies in the hand-written `frontend/src/lib/api.ts`. The contract is correct and `api.ts` is too loose:

* `MissionDetail.plans[].validation_passed` can be `null` (the unvalidated baseline of a failed solve). `api.ts` says `boolean`.
* `Plan.validation` can be `{}` (`NotValidated`). `api.ts` always expects `{passed, checks, summary}`.
* `Overview.latest_plan.kpis` / `baseline_kpis` and `ExecutionRecord.impact.plan_kpis` are `KpiSummary` (no `hourly_profile`). `api.ts` says `Kpis`.
* `OptimizedPlanExplanation.llm_detail` is `string | null`. `api.ts` says `string | undefined`.

## Conventions

* **Units** are in the field names (`_kwh`, `_jod`, `_kg`, `_pct`, `_h`, `_ms`) and also in the machine-readable `x-unit` keyword and in each description, e.g. `[kWh]`.
* **Slots:** `start`, `end`, `due`, `release` and `duration` in schedules are integer slot indices. One slot lasts `FactoryInfo.slot_minutes` minutes, counted from `FactoryInfo.horizon_start`.
* **Timestamps** are strings in exactly the shape Python's `datetime.isoformat()` writes: `YYYY-MM-DDTHH:MM:SS`, plus `.ffffff` only when the microseconds are non-zero. The schemas describe them with a `pattern` (and an `x-timezone` note), not `format: date-time`, because RFC 3339 requires an offset.
  * `created_at`, `updated_at`, `ts`, `started_at`, `finished_at`: UTC with **no offset** (`UTC_TIMESTAMP_PATTERN`).
  * `FactoryInfo.horizon_start` and dispatch `start` / `end`: plant-local time. They carry an offset only if the dataset's `horizon_start` has one (the bundled dataset has none) (`PLANT_DATETIME_PATTERN`).
* **Required fields:** a response always serialises every field of its model, defaults included, so every response property is in `required`. The one exception is `ValidationIssue.ctx`, which FastAPI adds only for some error types. Request schemas keep defaulted fields optional.
* **Stored copies of request models:** a mission's `config` and a decision's `modifications` are returned with every key present, so responses use `StoredMissionConfig` (`StoredWeights`, `StoredScenario`) and `StoredModification`. The request bodies stay `MissionCreate` (`Weights`, `Scenario`) and `Modification`. Dataset models (`FactoryInfo`, `Machine`, `Order` ...) are response-side mirrors of `core/domain.py` defined in `schemas.py`; the domain module is unchanged.
* **Nullability:** a field that can be `null` is still *required*, i.e. it is always present. When the backend omits a key entirely in some situations, the contract uses separate union variants instead of an invented `null`:
  * `PlanValidation | NotValidated` — `NotValidated` is `{}`, the baseline of a mission whose solve failed;
  * `OptimizedPlanExplanation | ModifiedPlanExplanation`;
  * `ConstraintCheck | ObjectiveCheck | SolverStatusCheck` — checks C11 and C12 add a `detail`;
  * `LlmStatusProbed | LlmStatusBasic` — `installed_models` is present only when Ollama answered.
* **Errors:** every 4xx/5xx returns `ErrorResponse` (`{"detail": "<message>"}`). An unhandled server error returns 500 with `detail` = `Internal server error (reference ERR-xxxxxxxxxxxx).`; the same reference is logged with the full traceback on logger `optifact.api`. Deliberate 500s from the approval workflow keep their existing detail. A request that doesn't match its schema returns 422 `RequestValidationErrorResponse` (`detail` is a list). `POST /api/plans/{id}/decision` can also return a business-rule 422, such as REJECT without a reason, which uses `ErrorResponse`.
* **Free-form JSON:** agent-trace `output`, tool-call `arguments` and `result`, and audit `details` are JSON objects whose shape depends on the agent, tool or event. They are typed `JsonObject` on purpose.

## Known limitations

* **Request bodies allow unknown fields**, as they did before the contract, so request schemas are not `additionalProperties: false`. Response schemas are.
* **No CORS headers on unhandled 500s.** Starlette produces the catch-all 500 in its outermost middleware, outside `CORSMiddleware`. A cross-origin browser client sees a CORS error instead of the `ErrorResponse` body. Handled errors (404/409/422 and the approval 500) do carry CORS headers. The bundled UI is same-origin (Vite proxy in dev, backend-served build in production), so it is not affected. This was already the case before the contract.
* **Unhandled exceptions are logged twice:** once by the handler (with the reference and traceback on `optifact.api`) and once by the ASGI server, because Starlette re-raises after responding.
* **Unknown `GET /api/...` paths** return the SPA's `index.html` with status 200 when `frontend/dist` exists, not a 404 `ErrorResponse`. The catch-all SPA route predates the contract.
