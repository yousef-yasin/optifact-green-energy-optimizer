"""Mission orchestrator: runs the eight agents as an explicit, persisted state machine."""
from __future__ import annotations

import threading
import traceback

from app.db import DatasetRow, Mission, SessionLocal, audit
from core.domain import FactoryDataset, MissionConfig

from .approval_controller import ApprovalControllerAgent
from .base import AgentStatus, MissionState
from .data_quality import DataQualityAgent
from .energy_intelligence import EnergyIntelligenceAgent
from .explanation_agent import ExplanationAgent
from .factory_intelligence import FactoryIntelligenceAgent
from .optimization_agent import OptimizationAgent
from .production_planning import ProductionPlanningAgent
from .validation_agent import ValidationAgent

PIPELINE = [
    FactoryIntelligenceAgent, DataQualityAgent, EnergyIntelligenceAgent, ProductionPlanningAgent,
    OptimizationAgent, ValidationAgent, ExplanationAgent, ApprovalControllerAgent,
]
AGENT_NAMES = [a.name for a in PIPELINE]
AGENT_ROLES = {a.name: a.role for a in PIPELINE}


def _set(mission_id: str, **fields) -> None:  # noqa: ANN003
    with SessionLocal() as s:
        m = s.get(Mission, mission_id)
        for k, v in fields.items():
            setattr(m, k, v)
        s.commit()


def run_mission(mission_id: str) -> str:
    """Run synchronously; returns the final mission status."""
    try:
        with SessionLocal() as s:
            m = s.get(Mission, mission_id)
            if m is None:
                raise ValueError(f"mission {mission_id} not found")
            m.status = "RUNNING"
            audit(s, m.created_by, "MISSION_STARTED", "mission", m.id, {"config": m.config})
            s.commit()
            dataset = s.get(DatasetRow, m.dataset_id)
            if dataset is None:
                raise ValueError(f"dataset {m.dataset_id} not found")
            ds = FactoryDataset.model_validate(dataset.payload)
            cfg = MissionConfig.model_validate(m.config)
        state = MissionState(mission_id=mission_id, dataset=ds, config=cfg)
        final = "FAILED"
        seq = 0
        skip_to_explain = False
        for cls in PIPELINE:
            if skip_to_explain and cls not in (ExplanationAgent, ApprovalControllerAgent):
                continue
            seq += 1
            _set(mission_id, current_agent=cls.name)
            outcome = cls(mission_id, seq).execute(state)
            if outcome.status == AgentStatus.FAILED:
                _set(mission_id, status="FAILED", error=f"{cls.name}: {outcome.summary}", current_agent=None)
                return "FAILED"
            if outcome.status == AgentStatus.BLOCKED:
                if cls is DataQualityAgent:
                    _set(mission_id, status="BLOCKED", error=outcome.summary, current_agent=None)
                    return "BLOCKED"
                if cls is OptimizationAgent:
                    final = "INFEASIBLE" if state.solver["status"] == "INFEASIBLE" else "NO_SOLUTION"
                    skip_to_explain = True
                elif cls is ValidationAgent:
                    final = "BLOCKED"
                    skip_to_explain = True
        if not skip_to_explain:
            final = "AWAITING_APPROVAL"
        _set(mission_id, status=final, current_agent=None,
             error=None if final == "AWAITING_APPROVAL" else _set_error(state, final))
        with SessionLocal() as s:
            audit(s, "system", "MISSION_FINISHED", "mission", mission_id, {"status": final})
            s.commit()
        return final
    except Exception as exc:  # noqa: BLE001
        with SessionLocal() as s:
            m = s.get(Mission, mission_id)
            if m is not None:
                m.status = "FAILED"
                m.current_agent = None
                m.error = f"{type(exc).__name__}: {exc}\n{traceback.format_exc()[-2000:]}"
                audit(s, "system", "MISSION_FINISHED", "mission", mission_id, {"status": "FAILED"})
                s.commit()
        return "FAILED"


def _set_error(state: MissionState, final: str) -> str:
    if final in ("INFEASIBLE", "NO_SOLUTION"):
        return state.facts.get("explanation", {}).get("text") or f"solver status {state.solver['status']}"
    return "optimized plan failed independent validation"


def start_mission_async(mission_id: str) -> threading.Thread:
    t = threading.Thread(target=run_mission, args=(mission_id,), name=f"mission-{mission_id}", daemon=True)
    t.start()
    return t
