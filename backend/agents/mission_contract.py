"""Validated bridge from a reviewed mission to the current solver configuration."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator

from core.domain import FactoryDataset, MissionConfig, Scenario, Weights


class ReviewedWeights(Weights):
    model_config = ConfigDict(extra="forbid")


class ReviewedScenario(Scenario):
    model_config = ConfigDict(extra="forbid")


class ReviewedMission(BaseModel):
    """Explicit choices supplied by a planner, not inferred by an LLM."""
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    dataset_id: str = Field(min_length=1)
    order_ids: list[str] = Field(min_length=1)
    horizon_hours: int = Field(gt=0)
    weights: ReviewedWeights
    scenario: ReviewedScenario = Field(default_factory=ReviewedScenario)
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
    if selected != available:
        issues.append("The current solver requires all dataset orders; order subsets are not supported.")
    if mission.horizon_hours != dataset.info.horizon_hours:
        issues.append("The current solver uses the dataset planning horizon; custom horizons are not supported.")
    config = None if issues else MissionConfig(name=mission.name, weights=mission.weights,
                                                scenario=mission.scenario, time_limit_s=mission.time_limit_s,
                                                workers=mission.workers)
    return MissionCompatibility(compatible=not issues, issues=issues,
                                config=config.model_dump() if config is not None else None)
