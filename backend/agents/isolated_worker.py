"""Subprocess entry point for explicitly registered, side-effect-free tools."""
from __future__ import annotations

import json
import sys

from .data_quality import inspect_payload

def evaluate_assignment(payload):
    from core.domain import FactoryDataset, MissionConfig
    from core.problem import build_problem
    from optimization.evaluator import evaluate
    ds = FactoryDataset.model_validate(payload["dataset"])
    config = MissionConfig.model_validate(payload["config"])
    return evaluate(build_problem(ds, config.scenario), payload["assignment"])


def validate_assignment(payload):
    from core.domain import FactoryDataset, MissionConfig
    from core.problem import build_problem
    from .validation_agent import validate_plan
    ds = FactoryDataset.model_validate(payload["dataset"])
    config = MissionConfig.model_validate(payload["config"])
    return validate_plan(build_problem(ds, config.scenario), payload["plan"], None, config.weights)


PURE_TOOLS = {"inspect_record_schemas": inspect_payload,
              "evaluate_assignment": evaluate_assignment, "validate_assignment": validate_assignment}


def main() -> None:
    request = json.load(sys.stdin)
    tool = PURE_TOOLS.get(request["tool"])
    if tool is None:
        raise ValueError("Tool is not registered for isolated execution")
    result = tool(request["payload"])
    json.dump(result, sys.stdout, ensure_ascii=True, allow_nan=False)


if __name__ == "__main__":
    main()
