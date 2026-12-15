"""Mission orchestrator: runs the eight agents as an explicit, persisted state machine."""
from __future__ import annotations

import threading
import traceback

from sqlalchemy import select

from app.config import settings
from app.db import AgentRun, DatasetRow, Mission, SessionLocal, audit, utcnow
from core.domain import FactoryDataset, MissionConfig

from .approval_controller import ApprovalControllerAgent
from .agent_process import run_agent
from .base import Agent, AgentOutcome, AgentStatus, MissionState
from .data_quality import DataQualityAgent, inspect_payload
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
AGENT_REGISTRY = {a.name: a for a in PIPELINE}


def _finish(mission_id: str, status: str, error: str | None = None) -> None:
    with SessionLocal() as s:
        mission = s.get(Mission, mission_id)
        mission.status, mission.error, mission.current_agent = status, error, None
        audit(s, "system", "MISSION_FINISHED", "mission", mission_id, {"status": status})
        s.commit()


def _set(mission_id: str, **fields) -> None:  # noqa: ANN003
    with SessionLocal() as s:
        m = s.get(Mission, mission_id)
        for k, v in fields.items():
            setattr(m, k, v)
        s.commit()


def _close_interrupted_agent(mission_id: str, seq: int, name: str, reason: str) -> None:
    """The worker has exited; no further tool writes can occur from that worker."""
    with SessionLocal() as s:
        run = s.scalar(select(AgentRun).where(AgentRun.mission_id == mission_id, AgentRun.seq == seq)
                       .order_by(AgentRun.id.desc()))
        if run is None:
            run = AgentRun(mission_id=mission_id, seq=seq, agent=name, status=AgentStatus.FAILED)
            s.add(run)
        run.status, run.error, run.summary = AgentStatus.FAILED, reason, reason
        run.finished_at = utcnow()
        if run.started_at:
            run.duration_ms = max(0, int((run.finished_at - run.started_at).total_seconds() * 1000))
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
            raw_payload = dataset.payload
            report = inspect_payload(raw_payload)
            if report["invalid_records"]:
                class _SchemaPreflight(Agent):
                    name = DataQualityAgent.name

                    def run(self, state: MissionState) -> AgentOutcome:
                        records = self.tool("inspect_record_schemas", {}, lambda: inspect_payload(state.dataset))
                        return AgentOutcome(status=AgentStatus.BLOCKED,
                                            summary="Invalid factory records; optimization blocked.",
                                            output={"records": records, "quality_score": None,
                                                    "score_note": "Not scored: dataset failed schema validation."})

                _SchemaPreflight(mission_id, 1).execute(MissionState(mission_id, raw_payload, None))
                _finish(mission_id, "BLOCKED", "Invalid factory records; see data quality trace.")
                return "BLOCKED"
            ds = FactoryDataset.model_validate(raw_payload)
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
            if cls is ApprovalControllerAgent:
                # This stage commits plans; do not terminate it mid-transaction.
                outcome = cls(mission_id, seq).execute(state)
            else:
                try:
                    outcome, state = run_agent(cls.name, mission_id, seq, state, _agent_timeout(cls, cfg))
                except (TimeoutError, RuntimeError) as exc:
                    _close_interrupted_agent(mission_id, seq, cls.name, str(exc))
                    _finish(mission_id, "FAILED", str(exc))
                    return "FAILED"
            if outcome.status == AgentStatus.FAILED:
                _finish(mission_id, "FAILED", f"{cls.name}: {outcome.summary}")
                return "FAILED"
            if outcome.status == AgentStatus.BLOCKED:
                if cls is DataQualityAgent:
                    _finish(mission_id, "BLOCKED", outcome.summary)
                    return "BLOCKED"
                if cls is OptimizationAgent:
                    final = "INFEASIBLE" if state.solver["status"] == "INFEASIBLE" else "NO_SOLUTION"
                    skip_to_explain = True
                elif cls is ValidationAgent:
                    final = "BLOCKED"
                    skip_to_explain = True
                elif cls is ApprovalControllerAgent and not skip_to_explain:
                    _finish(mission_id, "BLOCKED", outcome.summary)
                    return "BLOCKED"
        if not skip_to_explain:
            final = "AWAITING_APPROVAL"
        _finish(mission_id, final, None if final == "AWAITING_APPROVAL" else _set_error(state, final))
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


def _agent_timeout(cls: type[Agent], cfg: MissionConfig) -> float:
    """The solver may use its whole configured time limit (plus diagnosis and model building) before it counts as hung."""
    if cls is OptimizationAgent:
        return max(settings.agent_timeout_s, cfg.time_limit_s + min(30.0, cfg.time_limit_s) + 60.0)
    return settings.agent_timeout_s


def start_mission_async(mission_id: str) -> threading.Thread:
    t = threading.Thread(target=run_mission, args=(mission_id,), name=f"mission-{mission_id}", daemon=True)
    t.start()
    return t
