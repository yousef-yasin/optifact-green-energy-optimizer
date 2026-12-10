# Agent workflow

The mission orchestrator runs Factory Intelligence, Data Quality, Energy
Intelligence, Production Planning, Optimization, Validation, Decision
Explanation, and the Human Approval Controller in that order. Agent runs and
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
application attempts to use the configured local Ollama model and falls back
to deterministic text on errors, unsupported numbers, or any changed wording.
This intentionally conservative gate prevents unchecked qualitative claims;
free-form LLM rewrites remain disabled until semantic verification exists.
The LLM cannot approve or modify a plan.

Comparisons are shown only when the baseline passes independent validation.
The explanation lists observed assignment and timing changes but does not
attribute an individual choice to a constraint without solver evidence.

Run focused tests from the repository root with
`backend\.venv\Scripts\python.exe -m pytest backend\agents\tests -q`.
Run the complete suite with `backend\.venv\Scripts\python.exe -m pytest`.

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
demand multiplier, deadline shift and material constraint enforcement. Other
constraints or preferences are not accepted by this contract. Both endpoints
use the generated schemas in `contracts/`.

The orchestrator uses a fixed pipeline and an agent registry. The in-process
tool registry inventories tools as they are invoked; durable call history is
stored separately. On restart, interrupted missions and running agent records
are marked failed and audited rather than replayed. Tools can opt in to bounded
retries for explicitly specified transient exception types; each attempt is
traced, and callers must ensure the tool is idempotent. Side-effecting tools
are never retried automatically. Ollama retries transient network errors once;
the solver and Ollama have their own time limits. The seven pre-approval
agents run in separate processes, with a configurable hard limit
`OPTIFACT_AGENT_TIMEOUT_S` (default 300 seconds). On timeout the worker is
terminated, its trace is closed as failed, and the mission is not advanced.
For SQLite this requires a file-backed database; relative paths are resolved
against the parent process before the worker starts. In-memory SQLite cannot
be shared with worker processes and is rejected explicitly.
Schema inspection additionally has a 30-second subprocess timeout. The
approval controller still runs transactionally in process and is not subject
to the general worker timeout: terminating it mid-commit could leave an
ambiguous approval state. Its operations are not automatically retried.
