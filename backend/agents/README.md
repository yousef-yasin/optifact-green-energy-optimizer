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

`OPTIFACT_LLM_MODE=off` uses deterministic explanations. In `auto` mode the
application attempts to use the configured local Ollama model and falls back
to deterministic text on errors or unsupported numbers. Numeric checking is
not semantic fact checking: an LLM can still make an incorrect qualitative
claim with valid numbers. The deterministic explanation and underlying results
remain available for review. The LLM cannot approve or modify a plan.

Run focused tests from the repository root with
`backend\.venv\Scripts\python.exe -m pytest backend\agents\tests -q`.
Run the complete suite with `backend\.venv\Scripts\python.exe -m pytest`.

The current API accepts structured mission configuration. The standalone
`mission_interpreter.interpret_mission` creates a conservative draft and
clarification questions, but is not yet connected to the API or solver. Its
keyword matching identifies mentioned topics, not their priority or intent;
review is required. The
orchestrator currently uses a fixed pipeline and does not provide general agent
retries or timeouts; the solver and Ollama have their own time limits. These
are outstanding requirements, not capabilities implied by the agent names.
