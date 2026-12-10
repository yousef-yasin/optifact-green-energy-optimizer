"""Validated bridge from a reviewed mission to the current solver configuration."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator

from core.domain import FactoryDataset, MissionConfig, Scenario, Weights
from .mission_constraints import HardConstraint, compile_constraints


class ReviewedWeights(Weights):
    model_config = ConfigDict(extra="forbid")


class ReviewedScenario(Scenario):
    model_config = ConfigDict(extra="forbid")


class ReviewedMission(BaseModel):
    """Explicit choices supplied by a planner, not inferred by an LLM."""
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    dataset_id: str = Field(min_length=1)
    order_ids: list[str] = Field(min_length=1, description="Existing order IDs from the selected source dataset.")
    horizon_hours: int = Field(gt=0, description="Hours from dataset horizon start; cannot exceed source horizon.")
    weights: ReviewedWeights
    scenario: ReviewedScenario = Field(default_factory=ReviewedScenario)
    hard_constraints: list[HardConstraint] = Field(default_factory=list, max_length=100,
        description="Planner-confirmed restrictions. All hours are relative to the dataset horizon start.")
    time_limit_s: float = Field(default=30, ge=1, le=600)
    workers: int = Field(default=8, ge=1, le=32)
    created_by: str = Field(default="planner", min_length=1, max_length=100)
    run_async: bool = True

    @model_validator(mode="after")
    def unique_orders(self) -> "ReviewedMission":
        if len(set(self.order_ids)) != len(self.order_ids):
            raise ValueError("order_ids must be unique")
        return self


class OutputWeights(Weights):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class OutputScenario(Scenario):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class OutputMissionConfig(MissionConfig):
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
    weights: OutputWeights
    scenario: OutputScenario


class MissionCompatibility(BaseModel):
    compatible: bool
    issues: list[str]
    config: OutputMissionConfig | None


def validate_mission(mission: ReviewedMission, dataset: FactoryDataset) -> MissionCompatibility:
    """Reject selections the current solver would silently ignore."""
    issues = []
    if mission.dataset_id != dataset.info.id:
        issues.append("Dataset ID does not match the selected factory dataset.")
    available = {order.id for order in dataset.orders}
    selected = set(mission.order_ids)
    unknown = sorted(selected - available)
    if unknown:
        issues.append("Unknown order IDs: " + ", ".join(unknown))
    if mission.horizon_hours > dataset.info.horizon_hours:
        issues.append("The planning horizon cannot exceed the available dataset horizon.")
    if not issues:
        try:
            _scoped_dataset(mission, dataset)
        except ValueError as exc:
            issues.append(str(exc))
    config = None if issues else MissionConfig(name=mission.name, weights=mission.weights,
                                                scenario=mission.scenario, time_limit_s=mission.time_limit_s,
                                                workers=mission.workers)
    return MissionCompatibility(compatible=not issues, issues=issues,
                                config=config.model_dump() if config is not None else None)


def mission_snapshot(mission: ReviewedMission, dataset: FactoryDataset, snapshot_id: str) -> FactoryDataset:
    """Freeze the selected scope so solving, revalidation and execution use identical data."""
    result = validate_mission(mission, dataset)
    if not result.compatible:
        raise ValueError("; ".join(result.issues))
    snapshot = _scoped_dataset(mission, dataset)
    snapshot.info.id = snapshot_id
    return snapshot


def _scoped_dataset(mission: ReviewedMission, dataset: FactoryDataset) -> FactoryDataset:
    snapshot = dataset.model_copy(deep=True)
    snapshot.info.horizon_hours = mission.horizon_hours
    selected = set(mission.order_ids)
    snapshot.orders = [order for order in snapshot.orders if order.id in selected]
    return compile_constraints(snapshot, mission.hard_constraints, mission.scenario.deadline_shift_hours)
