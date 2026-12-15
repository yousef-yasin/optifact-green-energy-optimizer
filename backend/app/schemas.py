"""OPTIFACT shared API contract: request, response and error models.

These Pydantic models are the single source of truth for every JSON payload the
HTTP API accepts or returns. They describe the payloads the backend ALREADY
produces (see app/main.py, agents/*, optimization/*); they do not add behaviour.

Conventions
-----------
* Units are carried in field names (``_kwh``, ``_jod``, ``_kg``, ``_pct``, ``_h``)
  and repeated machine-readably as the ``x-unit`` JSON-Schema keyword.
* "slot" values are integer indices on the planning grid; one slot lasts
  ``FactoryInfo.slot_minutes`` minutes (15 in the demo) from ``FactoryInfo.horizon_start``.
* Timestamps of persisted records (``created_at``, ``ts`` ...) are naive ISO-8601
  date-times in UTC (no offset), exactly as ``datetime.isoformat()`` writes them:
  ``YYYY-MM-DDTHH:MM:SS`` plus ``.ffffff`` when microseconds are non-zero. They are
  typed ``UtcTimestamp`` (a pattern, not ``format: date-time``, because RFC 3339
  requires an offset). Plant times (``horizon_start``, dispatch ``start``/``end``) are
  ``PlantDateTime``: they carry whatever offset the dataset's ``horizon_start`` has
  (none in the bundled datasets).
* Response models list every field in ``required``: the API always serialises every
  field of a response model (defaults included). Nullable fields are required and nullable.
* Response models forbid unknown fields, so any drift between the backend and
  this contract fails loudly in tests instead of being silently dropped.
* Fields that the backend omits entirely in some situations are modelled as
  separate variants of a union (never as an invented ``null``).
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, JsonValue, WithJsonSchema

from core import domain
from core.domain import FactoryDataset, MissionConfig, Scenario, Weights
from agents.mission_contract import MissionCompatibility, ReviewedMission
from agents.mission_interpreter import MissionDraft, MissionText

CONTRACT_VERSION = "1.0.0"


# ============================================================================ helpers
class Strict(BaseModel):
    """Base for response models: unknown fields are a contract violation, and every field
    (defaulted ones included) is always serialised, so the JSON Schema marks all of them required."""
    model_config = ConfigDict(extra="forbid", json_schema_serialization_defaults_required=True)


def U(unit: str, description: str, **kw: Any) -> Any:  # noqa: N802 - short, readable field factory
    """Field carrying a physical / monetary unit."""
    return Field(description=f"{description} [{unit}]", json_schema_extra={"x-unit": unit}, **kw)


def D(description: str, **kw: Any) -> Any:  # noqa: N802
    return Field(description=description, **kw)


# ============================================================================ enums
AgentName = Literal[
    "Factory Intelligence Agent", "Data Quality Agent", "Energy Intelligence Agent", "Production Planning Agent",
    "Optimization Agent", "Independent Validation Agent", "Decision Explanation Agent", "Human Approval Controller",
]
MissionStatus = Literal[
    "CREATED", "RUNNING", "AWAITING_APPROVAL", "INFEASIBLE", "NO_SOLUTION", "BLOCKED", "FAILED",
    "APPROVED", "REJECTED", "EXECUTED",
]
PlanKind = Literal["BASELINE", "OPTIMIZED", "MODIFIED"]
PlanStatus = Literal["REFERENCE", "PENDING_APPROVAL", "INVALID", "APPROVED", "REJECTED", "SUPERSEDED", "EXECUTED"]
AgentRunStatus = Literal["PENDING", "RUNNING", "COMPLETED", "WARNING", "BLOCKED", "FAILED", "SKIPPED"]
ToolCallStatus = Literal["OK", "ERROR"]
SolverStatus = Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNKNOWN", "MODEL_INVALID"]
DecisionAction = Literal["APPROVE", "REJECT", "MODIFY"]
ExecutionStatus = Literal["RELEASED_SIMULATED"]
Stage = Literal["FORMING", "FINISHING"]
TariffBand = Literal["PEAK", "SHOULDER", "OFF_PEAK"]
ExplanationSource = Literal["deterministic", "llm"]
AuditEvent = Literal[
    "DATASET_LOADED", "DATASET_IMPORTED", "MISSION_CREATED", "MISSION_REVIEW_CONFIRMED", "MISSION_STARTED", "MISSION_FINISHED", "PLAN_CREATED",
    "APPROVAL_REQUESTED", "DECISION_REFUSED", "PLAN_APPROVED", "PLAN_REJECTED", "PLAN_MODIFIED",
    "EXECUTION_BLOCKED", "PLAN_EXECUTED", "REPORT_GENERATED",
]
AuditEntityType = Literal["dataset", "mission", "plan"]

MissionId = Annotated[str, Field(pattern=r"^MSN-[0-9a-f]{10}$", examples=["MSN-1a2b3c4d5e"])]
PlanId = Annotated[str, Field(pattern=r"^PLN-[0-9a-f]{10}$", examples=["PLN-1a2b3c4d5e"])]
ExecutionId = Annotated[str, Field(pattern=r"^EXE-[0-9a-f]{10}$", examples=["EXE-1a2b3c4d5e"])]
JsonObject = dict[str, JsonValue]

# --- timestamps: patterns that match datetime.isoformat() output exactly (see module docstring)
_ISO_LOCAL = r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{6})?"
_ISO_OFFSET = r"(Z|[+-][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{6})?)?)?"
UTC_TIMESTAMP_PATTERN = f"^{_ISO_LOCAL}$"
PLANT_DATETIME_PATTERN = f"^{_ISO_LOCAL}{_ISO_OFFSET}$"
UtcTimestamp = Annotated[str, Field(
    pattern=UTC_TIMESTAMP_PATTERN, examples=["2026-12-03T14:30:51.123456"],
    json_schema_extra={"x-timezone": "UTC, naive (no offset)"})]
#: horizon_start-derived plant time. The string is passed through unchanged from the backend.
PlantTime = Annotated[str, Field(
    pattern=PLANT_DATETIME_PATTERN, examples=["2026-01-05T06:15:00"],
    json_schema_extra={"x-timezone": "plant-local; offset only if the dataset's horizon_start has one"})]
#: The domain's ``horizon_start`` (a datetime) documented with the same pattern instead of ``format: date-time``.
PlantDateTime = Annotated[datetime, WithJsonSchema({
    "type": "string", "pattern": PLANT_DATETIME_PATTERN, "examples": ["2026-01-05T00:00:00"],
    "x-timezone": "plant-local; offset only if the dataset's horizon_start has one"})]


# ============================================================================ errors
class ErrorResponse(Strict):
    """Error body for every 4xx/5xx raised by the application (FastAPI ``HTTPException`` format)."""
    detail: str = D("Human-readable reason for the error.")


class ValidationIssue(BaseModel):
    """One request-validation problem, as produced by FastAPI / Pydantic."""
    model_config = ConfigDict(extra="allow")
    type: str = D("Pydantic error type, e.g. 'missing' or 'literal_error'.")
    loc: list[str | int] = D("Location of the offending value, e.g. ['body', 'action'].")
    msg: str = D("Human-readable message.")
    input: JsonValue = D("The rejected input value (always present; may be null).")
    ctx: JsonObject | None = D("Additional error context; only some error types include it.", default=None)


class RequestValidationErrorResponse(Strict):
    """422 body when the request does not match the declared request schema."""
    detail: list[ValidationIssue]


UnprocessableResponse = Annotated[
    Union[RequestValidationErrorResponse, ErrorResponse],
    Field(description="Either a request-schema violation (detail is a list) or a business-rule "
                      "violation such as REJECT without a reason (detail is a string)."),
]


# ============================================================================ requests
class MissionCreate(MissionConfig):
    """Body of POST /api/missions: a mission configuration plus run options."""
    dataset_id: str = "demo-plastics-plant"
    created_by: str = Field(default="planner", max_length=100)
    run_async: bool = True


class Modification(BaseModel):
    """A human edit to one operation of a plan."""
    op_id: str = D("Operation id, e.g. 'SO-104/FORM'.")
    machine_id: str | None = D("New machine; null keeps the current machine.", default=None)
    start_hour: float | None = Field(default=None, ge=0, description="New start, hours from horizon start; "
                                     "rounded to the nearest slot. Null keeps the current start. [h]",
                                     json_schema_extra={"x-unit": "h"})


class DecisionIn(BaseModel):
    """Body of POST /api/plans/{plan_id}/decision."""
    action: DecisionAction
    reviewer: str = Field(min_length=1, max_length=100)
    comment: str = ""
    modifications: list[Modification] = []


class ExecuteIn(BaseModel):
    """Body of POST /api/plans/{plan_id}/execute."""
    actor: str = Field(min_length=1, max_length=100)


class DatasetIn(BaseModel):
    """Body of POST /api/datasets: the tables of a factory, in the shape GET /api/datasets/{id} returns (without `derived`)."""
    dataset: JsonObject
    created_by: str = Field(default="planner", min_length=1, max_length=100)


# ============================================================================ system
class LlmStatusBasic(Strict):
    """LLM availability when Ollama was not probed (mode 'off') or was unreachable."""
    mode: str = D("Configured LLM mode ('auto' or 'off').")
    available: bool
    model: str | None = D("Configured Ollama model; null when the LLM is disabled.")
    detail: str


class LlmStatusProbed(Strict):
    """LLM availability after Ollama answered; lists the models installed there."""
    mode: str = D("Configured LLM mode ('auto' or 'off').")
    available: bool = D("True when the configured model is installed.")
    model: str
    installed_models: list[str | None]
    detail: str


LlmStatus = Union[LlmStatusProbed, LlmStatusBasic]


class HealthResponse(Strict):
    status: Literal["ok"]
    ortools: str = D("Installed Google OR-Tools version.")
    llm: LlmStatus
    agents: list[AgentName] = D("Agent pipeline in execution order.")


class AgentInfo(Strict):
    name: AgentName
    role: str


# ============================================================================ datasets
class DatasetSummary(Strict):
    id: str
    name: str
    is_synthetic: bool
    source: str


class DatasetCreated(Strict):
    dataset: DatasetSummary
    warnings: list[str] = D("Problems that do not prevent planning, e.g. an order window that is too short.")


class TariffHour(Strict):
    hour: int = U("h", "Hour index from horizon start")
    band: TariffBand
    price: float = U("JOD/kWh", "Electricity price at the start of the hour")


class DerivedOperationOption(Strict):
    machine_id: str
    hours: float = U("h", "Processing time on the slot grid")
    kwh: float = U("kWh", "Process energy")
    kwh_per_1000_units: float = U("kWh/1000 units", "Specific energy")
    scrap_kg: float = U("kg", "Scrap produced")


class DerivedOperation(Strict):
    op_id: str
    stage: Stage
    options: list[DerivedOperationOption]


class DatasetDerived(Strict):
    """Values derived from the dataset by the planning model (not stored inputs)."""
    horizon_slots: int = U("slot", "Planning horizon length")
    tariff_by_hour: list[TariffHour]
    operations: list[DerivedOperation]


# --- Response-side mirrors of the core.domain dataset models (core/domain.py is not modified).
# They inherit every field and validator; Strict adds extra="forbid" and marks defaulted fields as
# required, because responses always serialise them. The domain classes never appear in the API.
class FactoryInfo(domain.FactoryInfo, Strict):
    horizon_start: PlantDateTime = D("Start of the planning horizon (slot 0), plant-local.")


class Machine(domain.Machine, Strict):
    pass


class Product(domain.Product, Strict):
    pass


class Routing(domain.Routing, Strict):
    pass


class Order(domain.Order, Strict):
    pass


class Material(domain.Material, Strict):
    pass


class MaterialDelivery(domain.MaterialDelivery, Strict):
    pass


class TariffPeriod(domain.TariffPeriod, Strict):
    pass


class Downtime(domain.Downtime, Strict):
    pass


class Changeover(domain.Changeover, Strict):
    pass


class DatasetDetail(FactoryDataset, Strict):
    """A full factory dataset (inputs) plus planning-model derived values."""
    info: FactoryInfo
    machines: list[Machine]
    products: list[Product]
    routings: list[Routing]
    orders: list[Order]
    materials: list[Material]
    deliveries: list[MaterialDelivery]
    tariff: list[TariffPeriod]
    downtimes: list[Downtime]
    changeovers: list[Changeover]
    derived: DatasetDerived


class DatasetResetResponse(Strict):
    status: Literal["reloaded"]
    dataset_id: str


# ============================================================================ KPIs
class LateOrder(Strict):
    order_id: str
    late_hours: float = U("h", "Lateness beyond the due time")


class Co2eEstimate(Strict):
    """Only present when a documented grid emission factor is configured."""
    kg: float = U("kg CO2e", "Estimated emissions")
    factor_kg_per_kwh: float = U("kg CO2e/kWh", "Grid emission factor used")
    source: str = D("Documented source of the emission factor.")


class HourlyEnergy(Strict):
    hour: int = U("h", "Hour index from horizon start")
    kwh: float = U("kWh", "Energy drawn in this hour")
    band: TariffBand = D("Tariff band at the start of the hour.")
    price: float = U("JOD/kWh", "Price at the start of the hour")
    cost_jod: float = U("JOD", "Electricity cost of this hour")


class KpiSummary(Strict):
    """Plan KPIs without the hourly profile (used in overviews and execution impact)."""
    total_kwh: float = U("kWh", "Total electricity (process + changeovers)")
    process_kwh: float = U("kWh", "Electricity of production operations")
    changeover_kwh: float = U("kWh", "Electricity of changeovers")
    electricity_cost_jod: float = U("JOD", "Electricity cost at slot-exact time-of-use prices")
    avg_price_jod_per_kwh: float = U("JOD/kWh", "Average paid price; 0 when no energy is used")
    peak_kwh: float = U("kWh", "Energy in PEAK tariff periods")
    shoulder_kwh: float = U("kWh", "Energy in SHOULDER tariff periods")
    off_peak_kwh: float = U("kWh", "Energy in OFF_PEAK tariff periods")
    peak_share_pct: float = U("%", "Share of energy drawn in PEAK periods")
    max_demand_kw: float = U("kW", "Maximum average demand over one slot")
    waste_kg: float = U("kg", "Scrap + changeover purge")
    scrap_kg: float = U("kg", "Process scrap")
    purge_kg: float = U("kg", "Changeover purge material")
    good_output_kg: float = U("kg", "Mass of finished good units")
    units_finished: int = U("units", "Units completed through finishing")
    material_yield_pct: float = U("%", "good / (good + waste)")
    energy_intensity_kwh_per_kg: float = U("kWh/kg", "Total energy per kg good output")
    energy_intensity_kwh_per_1000_units: float = U("kWh/1000 units", "Total energy per 1000 finished units")
    changeover_count: int = U("count", "Changeovers that take machine time")
    changeover_hours: float = U("h", "Machine time spent in changeovers")
    makespan_hours: float = U("h", "End of the last operation, from horizon start")
    late_orders: list[LateOrder]
    orders_on_time: int = U("count", "Orders finished by their due time")
    orders_total: int = U("count", "Orders in the plan")
    machine_kwh: dict[str, float] = U("kWh", "Energy per machine id")
    machine_utilization_pct: dict[str, float] = U("%", "Busy share of the horizon per machine id")
    horizon_hours: float = U("h", "Planning horizon length")
    co2e: Co2eEstimate | None = D("Null unless a documented emission factor is configured.")
    co2e_status: str = D("Why CO2e is or is not reported.")


class Kpis(KpiSummary):
    """Full plan KPIs including the hourly energy profile."""
    hourly_profile: list[HourlyEnergy]


# ============================================================================ schedule
class ScheduledOperation(Strict):
    op_id: str = D("'<order id>/FORM' or '<order id>/FIN'.")
    order_id: str
    product_id: str
    stage: Stage
    machine_id: str
    start: int = U("slot", "Start slot")
    end: int = U("slot", "End slot (exclusive)")
    duration: int = U("slot", "Processing duration")
    quantity: int = U("units", "Units processed")
    run_kw: float = U("kW", "Running power")
    kwh: float = U("kWh", "Process energy")
    scrap_kg: float = U("kg", "Scrap produced")
    material_kg: dict[str, float] = U("kg", "Material consumed per material id, incl. scrap")
    due: int = U("slot", "Order due slot (deadline of the finishing stage)")
    release: int = U("slot", "Order release slot")


class ScheduledChangeover(Strict):
    machine_id: str
    from_product_id: str
    to_product_id: str
    before_op_id: str
    start: int = U("slot", "Start slot")
    end: int = U("slot", "End slot (exclusive); equals start for zero-time purges")
    minutes: int = U("min", "Changeover duration from the changeover table")
    kwh: float = U("kWh", "Changeover energy")
    purge_kg: float = U("kg", "Purged material")


class Schedule(Strict):
    operations: list[ScheduledOperation]
    changeovers: list[ScheduledChangeover]


Assignment = dict[str, tuple[str, int]]


# ============================================================================ validation
class ConstraintCheck(Strict):
    """Result of one independent check (C1-C10)."""
    id: str = Field(pattern=r"^C\d+$", description="Check id, e.g. 'C4'.")
    name: str
    passed: bool
    checked: int = U("count", "Items examined")
    violations: list[str] = D("Up to 50 violation messages.")
    violation_count: int = U("count", "Total violations (may exceed the listed messages)")


class ObjectiveReconciliation(Strict):
    """CP-SAT objective recomputed from the schedule (fils-equivalent integer terms)."""
    timing_terms: int = U("fils-eq", "Time-of-use cost and peak terms")
    machine_terms: int = U("fils-eq", "Energy and scrap terms of machine choices")
    changeover_terms: int = U("fils-eq", "Changeover energy, purge and cost terms")
    total: int = U("fils-eq", "Objective total")


class SolverStatusClaim(Strict):
    status: SolverStatus
    consistent: bool
    note: str


class ObjectiveCheck(ConstraintCheck):
    """C11: solver objective reproduced from the schedule."""
    detail: ObjectiveReconciliation


class SolverStatusCheck(ConstraintCheck):
    """C12: solver status claim consistent with the proven bound."""
    detail: SolverStatusClaim


CheckResult = Union[ConstraintCheck, ObjectiveCheck, SolverStatusCheck]


class PlanValidation(Strict):
    passed: bool = D("True only when every check passed.")
    checks: list[CheckResult]
    summary: str


class NotValidated(Strict):
    """Empty object: the plan was stored without validation (baseline of a mission whose solve failed)."""


# ============================================================================ solver
class SolverResult(Strict):
    """CP-SAT run statistics stored with a plan (the raw assignment is stored separately)."""
    engine: str
    status: SolverStatus
    has_solution: bool
    objective_value: int | None = U("fils-eq", "Objective of the returned solution; null without a solution")
    best_bound: int | None = U("fils-eq", "Proven lower bound; null without a solution")
    gap_pct: float | None = U("%", "Relative optimality gap; null without a solution")
    wall_time_s: float = U("s", "Solver wall time")
    build_time_s: float = U("s", "Model build time")
    time_limit_s: float = U("s", "Configured time limit")
    workers: int = U("count", "Search workers")
    num_variables: int = U("count", "Model variables")
    num_constraints: int = U("count", "Model constraints")
    num_conflicts: int = U("count", "Search conflicts")
    num_branches: int = U("count", "Search branches")
    hint_used: bool = D("True when the baseline warm start was supplied.")
    structural_issues: list[str] = D("Operations without any feasible machine window.")


# ============================================================================ explanation / comparison
class ComparisonRow(Strict):
    key: str = D("KPI key, e.g. 'total_kwh'.")
    label: str
    unit: str = D("Unit of baseline / optimized / delta.")
    # integer for count metrics (unit 'count'), number otherwise
    baseline: int | float = D("Baseline value, in `unit`.")
    optimized: int | float = D("Plan value, in `unit`.")
    delta: int | float = D("optimized - baseline, in `unit`.")
    delta_pct: float | None = U("%", "Relative change; null when the baseline is 0")


class KwhDecomposition(Strict):
    process_kwh_delta: float = U("kWh", "Change in process energy")
    changeover_kwh_delta: float = U("kWh", "Change in changeover energy")


class CostDecomposition(Strict):
    from_energy_volume_jod: float = U("JOD", "Cost change due to kWh volume at baseline average price")
    from_tariff_timing_jod: float = U("JOD", "Cost change due to the average price paid")
    total_delta_jod: float = U("JOD", "Total electricity cost change")


class WasteDecomposition(Strict):
    scrap_kg_delta: float = U("kg", "Change in scrap")
    purge_kg_delta: float = U("kg", "Change in purge")


class Comparison(Strict):
    """Plan KPIs versus the EDD baseline."""
    rows: list[ComparisonRow]
    kwh_decomposition: KwhDecomposition
    cost_decomposition: CostDecomposition
    waste_decomposition: WasteDecomposition


class PlanChange(Strict):
    """Operation moved by the optimizer relative to the baseline."""
    op: str
    baseline_machine: str
    optimized_machine: str
    baseline_start_h: float = U("h", "Baseline start")
    optimized_start_h: float = U("h", "Optimized start")
    machine_changed: bool


class AppliedModification(Strict):
    """Edit applied by a human to produce a MODIFIED plan."""
    op_id: str
    machine_id: str
    start_slot: int = U("slot", "Resulting start slot")


class OptimizedPlanExplanation(Strict):
    """Explanation stored with an OPTIMIZED plan."""
    deterministic_text: str = D("Number-exact narrative computed without an LLM.")
    text: str = D("Verified narrative, optionally preceded by LLM-selected exact sentence highlights.")
    source: ExplanationSource
    model: str | None = D("LLM model used, if any.")
    llm_detail: str | None
    comparison: Comparison | None = D("Null when no valid baseline exists.")
    changes: list[PlanChange]


class ModifiedPlanExplanation(Strict):
    """Explanation stored with a MODIFIED (human-edited) plan."""
    text: str
    source: Literal["deterministic"]
    comparison: Comparison | None
    changes: list[AppliedModification]


PlanExplanation = Union[OptimizedPlanExplanation, ModifiedPlanExplanation]


# ============================================================================ plans
class Plan(Strict):
    id: PlanId
    mission_id: MissionId
    kind: PlanKind
    version: int = D("Plan version within the mission (1 = solver output).")
    parent_id: PlanId | None = D("Plan this one was modified from.")
    status: PlanStatus
    assignment: Assignment = D("op_id -> [machine_id, start slot].")
    schedule: Schedule
    kpis: Kpis
    validation: PlanValidation | NotValidated
    solver: SolverResult | None = D("Null for BASELINE plans.")
    explanation: PlanExplanation | None = D("Null for BASELINE plans.")
    created_at: UtcTimestamp = D("UTC, naive ISO-8601.")


class StoredModification(Modification, Strict):
    """A Modification as stored with a decision: every key is present (null = unchanged)."""


class StoredWeights(Weights, Strict):
    """Objective weights as stored with a mission: every key is present."""


class StoredScenario(Scenario, Strict):
    """Scenario as stored with a mission: every key is present."""


class StoredMissionConfig(MissionConfig, Strict):
    """Mission configuration as stored and returned: every key is present."""
    weights: StoredWeights
    scenario: StoredScenario


class DecisionRecord(Strict):
    id: int
    action: DecisionAction
    reviewer: str
    comment: str
    modifications: list[StoredModification] | None = D("Only for MODIFY decisions.")
    resulting_plan_id: PlanId | None = D("Only for MODIFY decisions.")
    outcome: str
    created_at: UtcTimestamp = D("UTC, naive ISO-8601.")


class DispatchItem(Strict):
    op_id: str
    machine_id: str
    product_id: str
    quantity: int = U("units", "Units to process")
    start: PlantTime = D("Plant-local naive ISO-8601 (horizon_start + start slot).")
    end: PlantTime = D("Plant-local naive ISO-8601 (horizon_start + end slot).")


class ExecutionImpact(Strict):
    simulated: Literal[True] = D("Execution is always simulated in this prototype.")
    plan_kpis: KpiSummary
    comparison: Comparison | None
    note: str


class PlanExecution(Strict):
    """Execution record as embedded in a plan detail."""
    id: ExecutionId
    released_by: str
    status: ExecutionStatus
    created_at: UtcTimestamp = D("UTC, naive ISO-8601.")
    dispatch_list: list[DispatchItem]
    impact: ExecutionImpact


class PlanDetail(Strict):
    plan: Plan
    baseline: Plan | None = D("BASELINE plan of the same mission, if any.")
    decisions: list[DecisionRecord] = D("All decisions of the mission, oldest first.")
    execution: PlanExecution | None


class ExecutionRecord(Strict):
    """Execution record as listed by GET /api/executions."""
    id: ExecutionId
    plan_id: PlanId
    mission_id: MissionId
    released_by: str
    status: ExecutionStatus
    created_at: UtcTimestamp = D("UTC, naive ISO-8601.")
    impact: ExecutionImpact
    dispatch_list: list[DispatchItem]


# ============================================================================ approval
class DecisionRecorded(Strict):
    """Result of APPROVE or REJECT."""
    decision_id: int
    plan_id: PlanId
    plan_status: Literal["APPROVED", "REJECTED"]
    mission_status: Literal["APPROVED", "REJECTED"]


class PlanModified(Strict):
    """Result of MODIFY: a new plan version, independently revalidated."""
    decision_id: int
    new_plan_id: PlanId
    new_plan_status: Literal["PENDING_APPROVAL", "INVALID"]
    validation_passed: bool
    validation_summary: str
    failed_checks: list[CheckResult]


DecisionResponse = Union[DecisionRecorded, PlanModified]


class ExecuteResponse(Strict):
    execution_id: ExecutionId
    dispatched_operations: int = U("count", "Operations in the dispatch list")
    plan_status: Literal["EXECUTED"]


# ============================================================================ missions / trace
class Mission(Strict):
    id: MissionId
    dataset_id: str
    name: str
    status: MissionStatus
    current_agent: AgentName | None = D("Agent currently running; null when idle.")
    config: StoredMissionConfig
    error: str | None
    created_by: str
    created_at: UtcTimestamp = D("UTC, naive ISO-8601.")
    updated_at: UtcTimestamp = D("UTC, naive ISO-8601.")


class PlanSummary(Strict):
    id: PlanId
    kind: PlanKind
    version: int
    status: PlanStatus
    parent_id: PlanId | None
    validation_passed: bool | None = D("Null when the plan was stored without validation.")


class MissionDetail(Mission):
    plans: list[PlanSummary]
    active_plan_id: PlanId | None
    baseline_plan_id: PlanId | None


class ToolCallTrace(Strict):
    seq: int
    tool: str
    arguments: JsonObject = D("Tool arguments (long lists/strings truncated for readability).")
    result: JsonObject | None = D("Tool result (truncated like arguments); null when the tool raised.")
    status: ToolCallStatus
    duration_ms: int = U("ms", "Tool duration")
    error: str | None


class AgentRunTrace(Strict):
    id: int
    seq: int
    agent: AgentName
    role: str
    status: AgentRunStatus
    summary: str | None
    error: str | None
    output: JsonObject | None = D("Agent-specific output (truncated); null while running.")
    started_at: UtcTimestamp | None = D("UTC, naive ISO-8601.")
    finished_at: UtcTimestamp | None = D("UTC, naive ISO-8601.")
    duration_ms: int | None = U("ms", "Run duration")
    tool_calls: list[ToolCallTrace]


class MissionTrace(Strict):
    mission: Mission
    pipeline: list[AgentName]
    runs: list[AgentRunTrace]


# ============================================================================ overview / audit
class OverviewCounts(Strict):
    machines: int
    products: int
    orders: int
    materials: int
    units_ordered: int = U("units", "Sum of ordered quantities")
    maintenance_windows: int


class LatestPlanSummary(Strict):
    mission_id: MissionId
    plan_id: PlanId
    status: Literal["PENDING_APPROVAL", "APPROVED", "EXECUTED"]
    kpis: KpiSummary
    baseline_kpis: KpiSummary | None


class Overview(Strict):
    factory: FactoryInfo
    counts: OverviewCounts
    machines: list[Machine]
    recent_missions: list[Mission] = D("Up to 10 most recent missions.")
    latest_plan: LatestPlanSummary | None
    pending_approvals: int
    executions: int
    llm: LlmStatus


class AuditEntry(Strict):
    id: int
    ts: UtcTimestamp = D("UTC, naive ISO-8601.")
    actor: str
    event: AuditEvent
    entity_type: AuditEntityType
    entity_id: str
    details: JsonObject


# ============================================================================ registry
#: Models exported to contracts/schemas/ (name -> (type, JSON-Schema mode)).
CONTRACT_MODELS: dict[str, tuple[Any, str]] = {
    "ReviewedMission": (ReviewedMission, "validation"),
    "MissionCompatibility": (MissionCompatibility, "serialization"),
    "MissionText": (MissionText, "validation"),
    "MissionDraft": (MissionDraft, "serialization"),
    # errors
    "ErrorResponse": (ErrorResponse, "serialization"),
    "RequestValidationErrorResponse": (RequestValidationErrorResponse, "serialization"),
    # requests
    "MissionCreate": (MissionCreate, "validation"),
    "DecisionIn": (DecisionIn, "validation"),
    "ExecuteIn": (ExecuteIn, "validation"),
    "Modification": (Modification, "validation"),
    "StoredMissionConfig": (StoredMissionConfig, "serialization"),
    "Weights": (Weights, "validation"),
    "Scenario": (Scenario, "validation"),
    # system
    "HealthResponse": (HealthResponse, "serialization"),
    "AgentInfo": (AgentInfo, "serialization"),
    "LlmStatus": (LlmStatus, "serialization"),
    # datasets
    "DatasetSummary": (DatasetSummary, "serialization"),
    "DatasetDetail": (DatasetDetail, "serialization"),
    "DatasetResetResponse": (DatasetResetResponse, "serialization"),
    "FactoryInfo": (FactoryInfo, "serialization"),
    # missions
    "Mission": (Mission, "serialization"),
    "MissionDetail": (MissionDetail, "serialization"),
    "MissionTrace": (MissionTrace, "serialization"),
    "AgentRunTrace": (AgentRunTrace, "serialization"),
    # plans
    "PlanDetail": (PlanDetail, "serialization"),
    "Plan": (Plan, "serialization"),
    "Kpis": (Kpis, "serialization"),
    "KpiSummary": (KpiSummary, "serialization"),
    "Schedule": (Schedule, "serialization"),
    "PlanValidation": (PlanValidation, "serialization"),
    "SolverResult": (SolverResult, "serialization"),
    "Comparison": (Comparison, "serialization"),
    "PlanExplanation": (PlanExplanation, "serialization"),
    # approval / execution
    "DecisionResponse": (DecisionResponse, "serialization"),
    "ExecuteResponse": (ExecuteResponse, "serialization"),
    "ExecutionRecord": (ExecutionRecord, "serialization"),
    # overview / audit
    "Overview": (Overview, "serialization"),
    "AuditEntry": (AuditEntry, "serialization"),
}
