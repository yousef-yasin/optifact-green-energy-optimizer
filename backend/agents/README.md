# Agent workflow

The mission orchestrator runs Factory Intelligence, Data Quality, Energy
Intelligence, Production Planning, Optimization, Validation, Decision
Explanation, and the Human Approval Controller in that order. See the README's
"How the eight agents work" table for inputs, outputs and which ones use a model.
Agent runs and
tool calls are stored in the database. Critical data quality issues block the
solver. A solver result is independently validated before a plan is offered
for human approval; modified plans are validated again.

The data quality score is a diagnostic heuristic, not a probability: start at
100, subtract 25 per critical issue and 5 per warning, and clamp at zero.
Informational findings do not change it. A critical issue blocks optimization
regardless of the score. Material sufficiency is a lower-bound screening check;
it is not a substitute for the solver's time-dependent material constraints.
Raw persisted datasets are inspected before model construction. If a record
fails schema validation, a blocked Data Quality Agent run records field paths
and errors; no score is assigned and optimization does not run. For usable
datasets the report contains schema-valid and schema-invalid record paths,
missing field paths, counts, cross-record issues, blocking errors, warnings,
and the score formula. Schema-valid does not mean cross-record checks passed.
Trace summaries limit long lists to 25 entries; counts remain complete.

`OPTIFACT_LLM_MODE=off` uses deterministic explanations. In `auto` mode the
application asks the configured local Ollama model to select up to three exact
sentences to highlight. Only validated sentence IDs are accepted; the application
copies verified sentences and retains the full briefing, including qualifications.
Errors, invented prose, duplicate/out-of-range IDs and malformed responses fall
back to deterministic text. Free-form generated claims are never displayed.
The LLM cannot approve or modify a plan.
Run `backend\.venv\Scripts\python.exe scripts\verify_ollama.py` with Ollama
running to verify both optional model paths. The command saves source-linked
extraction and exact-sentence highlights in `artifacts/ollama_verification.json`
and exits unsuccessfully if either path falls back, making live verification
distinct from merely checking that fallback works.

Comparisons are shown only when the baseline passes independent validation.
The explanation lists observed assignment and timing changes, then independently
checks sampled alternative machines, baseline reversions and off-peak starts.
Each check holds other operations fixed and either reports validator failures or
recomputes objective and KPI deltas. The trace stores the evidence. At most 24
alternatives are checked with a five-second budget. This is local evidence, not
a claim that a choice is uniquely optimal or that coordinated rescheduling is
impossible. The report explicitly marks incomplete searches.

Run focused tests from the repository root with
`backend\.venv\Scripts\python.exe -m pytest backend\agents\tests -q`.
Run the complete suite with `backend\.venv\Scripts\python.exe -m pytest`; it includes
these tests. The root `conftest.py` binds every run to a throw-away database.

`POST /api/missions/interpret` creates a conservative draft and clarification
questions; keyword matching identifies mentioned topics and explicit language
cues with their source text, not verified intent or priority. All extracted
evidence requires human confirmation. Relative dates are never resolved without
an explicit date, time, and timezone. Set `use_llm` to true to request optional
local Ollama candidate extraction. Only nonempty exact quotations from the
request are accepted; the classification can still be wrong and requires
human confirmation. Mission extraction has a separate configurable timeout,
`OPTIFACT_MISSION_LLM_TIMEOUT_S` (default 180 seconds), because model loading
can be slow. A failed or disabled model falls back to the deterministic
draft. Neither method submits a mission or assigns solver weights.
`POST /api/missions/review` checks an
explicit `ReviewedMission` against the selected dataset and returns a solver
configuration only if it can be represented without losing requirements.
`POST /api/missions/reviewed` checks again and runs that configuration. The
reviewed flow supports selecting existing orders and shortening the horizon up
to the source dataset's horizon. It stores a separate, mission-specific
dataset snapshot, which the solver, modification validator and execution use.
The response's dataset ID refers to this snapshot; its `source` identifies the
original dataset. The source dataset is not changed. Longer horizons and
unknown orders are rejected, not silently ignored.
Weights are explicit integers from 0 to 10. The existing scenario controls
demand multiplier, deadline shift and material constraint enforcement.
`hard_constraints` additionally accepts:

- `order_window`: selected `order_id`, optional `earliest_start_hour` and/or
  `latest_finish_hour`; tightens the source window and requires zero scenario
  deadline shift to avoid conflicting interpretations.
- `machine_unavailable`: `machine_id`, `start_hour`, `end_hour` inside the horizon.
- `exclude_machines`: nonempty `machine_ids`, unavailable for the whole mission.
- `avoid_peak`: no processing or changeovers during daily PEAK tariff periods.
  This does not claim to eliminate standby electricity.

All times are hours relative to `horizon_start`. Conflicting order windows and
unknown references fail review. Restrictions are compiled into the snapshot's
order windows and downtime, so the existing solver and independent validator
enforce the same requirements through modifications and execution. Downtime is
rounded outward to the slot grid and overlapping intervals are merged. Review
checks representability; only the solver establishes feasibility. No constraint
is automatically relaxed to obtain a plan. Original confirmed requirements are
also stored in the audit trail as `MISSION_REVIEW_CONFIRMED`.

Interpretation returns source-linked `constraint_candidates` for explicit phrases
such as `Order SO-101 must finish by hour 20`, `Order SO-101 must start after hour 2`,
`Machine IM-01 must be unavailable from hour 2 to hour 4`,
`Must exclude machine IM-01`, and `Must avoid peak hours` (also
`يجب تجنب وقت الذروة`). These still require planner confirmation. Conditional,
ambiguous or unsupported prose remains evidence for clarification; no dates or
IDs are guessed. Submit the confirmed fields through `/missions/reviewed`;
submitting only the review response's config through the legacy `/missions`
endpoint does not carry the snapshot restrictions.
Unknown constraint kinds, arbitrary free-form constraints and extra fields are
rejected. Both endpoints
use the generated schemas in `contracts/`.

The orchestrator uses a fixed pipeline and an agent registry. The in-process
tool registry inventories tools as they are invoked; durable call history is
stored separately. On restart, interrupted missions and running agent records
are marked failed and audited rather than replayed. Tools can opt in to bounded
retries for explicitly specified transient exception types; each attempt is
traced, and callers must ensure the tool is idempotent. Side-effecting tools
are never retried automatically. Once a mission has an approved or released plan,
its leftover drafts can no longer be reopened, and a mission is released at most
once. Only one mission may be waiting or running. Ollama retries transient network errors once;
the solver and Ollama have their own time limits. The seven pre-approval
agents run in separate processes, with a configurable hard limit
`OPTIFACT_AGENT_TIMEOUT_S` (default 300 seconds; the Optimization Agent always gets
its solver time limit plus time to build and diagnose). On timeout the worker is
terminated, its trace is closed as failed, and the mission is not advanced.
For SQLite this requires a file-backed database; relative paths are resolved
against the parent process before the worker starts. In-memory SQLite cannot
be shared with worker processes and is rejected explicitly.
Schema inspection additionally has a 30-second subprocess timeout. Approval-time
schedule/KPI recalculation and independent validation are pure subprocess tools,
each bounded by `OPTIFACT_AGENT_TIMEOUT_S`. A timeout terminates the worker,
records failure, and leaves the parent plan unchanged. Database writes remain
transactional in the controller; they are not terminated mid-commit or retried.
SQLite uses its finite connection lock wait (five seconds). Decision and release
writes check the expected plan status atomically, so a stale concurrent request
cannot overwrite a newer decision. There is no blanket hard kill around commits.

For a live demonstration, run `backend\.venv\Scripts\python.exe scripts\serve_agent_demo.py`
and open `http://127.0.0.1:8011/agent-demo`. The page interprets a request, submits
confirmed constraints, streams real agent history, displays independent validation
and verifies execution is blocked before approval. It uses an isolated temporary
database and no LLM, and never approves or releases a plan. The short browser
recording is `artifacts/agent_live_demo.webm`; `artifacts/agent_demo_replay.gif`
is separately labelled as an animated replay, not a screen recording.
