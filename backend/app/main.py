"""OPTIFACT FastAPI application."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from agents import approval_controller
from agents.llm import llm_status
from agents.orchestrator import AGENT_NAMES, AGENT_ROLES, run_mission, start_mission_async
from core.dataset_io import load_dataset
from core.domain import FactoryDataset, MissionConfig
from core.problem import build_problem

from . import reports
from .config import ROOT, settings
from .db import (AgentRun, AuditLog, DatasetRow, Decision, Execution, Mission, Plan, ToolCall, audit,
                 get_session, init_db, new_id, SessionLocal)

DEMO_ID = "demo-plastics-plant"


def load_demo(reset: bool = False) -> None:
    with SessionLocal() as s:
        row = s.get(DatasetRow, DEMO_ID)
        if row and not reset:
            return
        ds = load_dataset(settings.demo_dataset_dir)
        payload = ds.model_dump(mode="json")
        if row:
            row.payload = payload
        else:
            s.add(DatasetRow(id=ds.info.id, name=ds.info.name, is_synthetic=True,
                             source="datasets/demo_factory (synthetic)", payload=payload))
        audit(s, "system", "DATASET_LOADED", "dataset", ds.info.id, {"reset": reset})
        s.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):  # noqa: ANN201
    init_db()
    load_demo()
    with SessionLocal() as s:  # missions interrupted by a restart must not look alive
        for m in s.scalars(select(Mission).where(Mission.status.in_(["RUNNING", "CREATED"]))):
            m.status, m.error, m.current_agent = "FAILED", "interrupted by server restart", None
        s.commit()
    yield


app = FastAPI(title="OPTIFACT API", version="1.0.0", lifespan=lifespan,
              description="The Green Industrial Decision Engine: agents + OR-Tools CP-SAT + human approval. "
                          "All bundled data is synthetic.")
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
                   allow_methods=["*"], allow_headers=["*"])


# ------------------------------------------------------------------ helpers
def _dataset(s: Session, dataset_id: str) -> FactoryDataset:
    row = s.get(DatasetRow, dataset_id)
    if not row:
        raise HTTPException(404, f"dataset {dataset_id} not found")
    return FactoryDataset.model_validate(row.payload)


def _plan_dict(p: Plan | None) -> dict[str, Any] | None:
    if p is None:
        return None
    return {"id": p.id, "mission_id": p.mission_id, "kind": p.kind, "version": p.version, "parent_id": p.parent_id,
            "status": p.status, "assignment": p.assignment, "schedule": p.schedule, "kpis": p.kpis,
            "validation": p.validation, "solver": p.solver, "explanation": p.explanation,
            "created_at": p.created_at.isoformat()}


def _mission_dict(m: Mission) -> dict[str, Any]:
    return {"id": m.id, "dataset_id": m.dataset_id, "name": m.name, "status": m.status,
            "current_agent": m.current_agent, "config": m.config, "error": m.error, "created_by": m.created_by,
            "created_at": m.created_at.isoformat(), "updated_at": m.updated_at.isoformat()}


def _active_plan(s: Session, mission_id: str) -> Plan | None:
    plans = list(s.scalars(select(Plan).where(Plan.mission_id == mission_id, Plan.kind != "BASELINE")
                           .order_by(Plan.version.desc())))
    for st in ("EXECUTED", "APPROVED", "PENDING_APPROVAL", "REJECTED"):
        for p in plans:
            if p.status == st:
                return p
    return plans[0] if plans else None


# ------------------------------------------------------------------ system
@app.get("/api/health")
def health() -> dict[str, Any]:
    import ortools
    return {"status": "ok", "ortools": ortools.__version__, "llm": llm_status(), "agents": AGENT_NAMES}


@app.get("/api/agents")
def agents() -> list[dict[str, str]]:
    return [{"name": n, "role": AGENT_ROLES[n]} for n in AGENT_NAMES]


# ------------------------------------------------------------------ datasets
@app.get("/api/datasets")
def list_datasets(s: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return [{"id": r.id, "name": r.name, "is_synthetic": r.is_synthetic, "source": r.source}
            for r in s.scalars(select(DatasetRow))]


@app.get("/api/datasets/{dataset_id}")
def get_dataset(dataset_id: str, s: Session = Depends(get_session)) -> dict[str, Any]:
    ds = _dataset(s, dataset_id)
    p = build_problem(ds)
    out = ds.model_dump(mode="json")
    out["derived"] = {
        "horizon_slots": p.horizon,
        "tariff_by_hour": [{"hour": h, "band": p.band[h * 60 // p.slot_minutes],
                            "price": p.price[h * 60 // p.slot_minutes]} for h in range(ds.info.horizon_hours)],
        "operations": [{"op_id": o.id, "stage": o.stage, "options": [
            {"machine_id": x.machine_id, "hours": x.duration * p.slot_hours, "kwh": round(x.kwh, 2),
             "kwh_per_1000_units": round(x.kwh / o.quantity * 1000, 3), "scrap_kg": round(x.scrap_kg, 2)}
            for x in o.options]} for o in p.operations],
    }
    return out


@app.post("/api/datasets/demo/reset")
def reset_demo() -> dict[str, str]:
    load_demo(reset=True)
    return {"status": "reloaded", "dataset_id": DEMO_ID}


# ------------------------------------------------------------------ overview
@app.get("/api/overview")
def overview(s: Session = Depends(get_session)) -> dict[str, Any]:
    ds = _dataset(s, DEMO_ID)
    missions = list(s.scalars(select(Mission).order_by(Mission.created_at.desc()).limit(10)))
    latest_plan = None
    for m in missions:
        p = _active_plan(s, m.id)
        if p is not None and p.status in ("PENDING_APPROVAL", "APPROVED", "EXECUTED"):
            base = s.scalar(select(Plan).where(Plan.mission_id == m.id, Plan.kind == "BASELINE"))
            latest_plan = {"mission_id": m.id, "plan_id": p.id, "status": p.status,
                           "kpis": {k: v for k, v in p.kpis.items() if k != "hourly_profile"},
                           "baseline_kpis": {k: v for k, v in base.kpis.items() if k != "hourly_profile"}
                           if base else None}
            break
    return {
        "factory": ds.info.model_dump(mode="json"),
        "counts": {"machines": len(ds.machines), "products": len(ds.products), "orders": len(ds.orders),
                   "materials": len(ds.materials), "units_ordered": sum(o.quantity_units for o in ds.orders),
                   "maintenance_windows": sum(1 for d in ds.downtimes if d.kind == "MAINTENANCE")},
        "machines": [m.model_dump() for m in ds.machines],
        "recent_missions": [_mission_dict(m) for m in missions],
        "latest_plan": latest_plan,
        "pending_approvals": s.query(Plan).filter(Plan.status == "PENDING_APPROVAL").count(),
        "executions": s.query(Execution).count(),
        "llm": llm_status(),
    }


# ------------------------------------------------------------------ missions
class MissionCreate(MissionConfig):
    dataset_id: str = DEMO_ID
    created_by: str = Field(default="planner", max_length=100)
    run_async: bool = True


@app.post("/api/missions", status_code=201)
def create_mission(body: MissionCreate, s: Session = Depends(get_session)) -> dict[str, Any]:
    _dataset(s, body.dataset_id)
    if s.scalar(select(Mission).where(Mission.status == "RUNNING")):
        raise HTTPException(409, "another mission is already running; wait for it to finish")
    cfg = MissionConfig.model_validate(body.model_dump(include=set(MissionConfig.model_fields)))
    m = Mission(id=new_id("MSN"), dataset_id=body.dataset_id, name=cfg.name, config=cfg.model_dump(mode="json"),
                created_by=body.created_by)
    s.add(m)
    audit(s, body.created_by, "MISSION_CREATED", "mission", m.id, cfg.model_dump(mode="json"))
    s.commit()
    if body.run_async:
        start_mission_async(m.id)
    else:
        run_mission(m.id)
    s.refresh(m)
    return _mission_dict(m)


@app.get("/api/missions")
def list_missions(s: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return [_mission_dict(m) for m in s.scalars(select(Mission).order_by(Mission.created_at.desc()))]


@app.get("/api/missions/{mission_id}")
def get_mission(mission_id: str, s: Session = Depends(get_session)) -> dict[str, Any]:
    m = s.get(Mission, mission_id)
    if not m:
        raise HTTPException(404, "mission not found")
    plans = list(s.scalars(select(Plan).where(Plan.mission_id == m.id).order_by(Plan.version)))
    return {**_mission_dict(m),
            "plans": [{"id": p.id, "kind": p.kind, "version": p.version, "status": p.status,
                       "parent_id": p.parent_id, "validation_passed": p.validation.get("passed")} for p in plans],
            "active_plan_id": (ap.id if (ap := _active_plan(s, m.id)) else None),
            "baseline_plan_id": next((p.id for p in plans if p.kind == "BASELINE"), None)}


@app.get("/api/missions/{mission_id}/trace")
def mission_trace(mission_id: str, s: Session = Depends(get_session)) -> dict[str, Any]:
    m = s.get(Mission, mission_id)
    if not m:
        raise HTTPException(404, "mission not found")
    runs = list(s.scalars(select(AgentRun).where(AgentRun.mission_id == mission_id).order_by(AgentRun.seq)))
    out = []
    for r in runs:
        calls = list(s.scalars(select(ToolCall).where(ToolCall.agent_run_id == r.id).order_by(ToolCall.seq)))
        out.append({"id": r.id, "seq": r.seq, "agent": r.agent, "role": AGENT_ROLES.get(r.agent, ""),
                    "status": r.status, "summary": r.summary, "error": r.error, "output": r.output,
                    "started_at": r.started_at.isoformat() if r.started_at else None,
                    "finished_at": r.finished_at.isoformat() if r.finished_at else None,
                    "duration_ms": r.duration_ms,
                    "tool_calls": [{"seq": c.seq, "tool": c.tool, "arguments": c.arguments, "result": c.result,
                                    "status": c.status, "duration_ms": c.duration_ms, "error": c.error}
                                   for c in calls]})
    return {"mission": _mission_dict(m), "pipeline": AGENT_NAMES, "runs": out}


# ------------------------------------------------------------------ plans
@app.get("/api/plans/{plan_id}")
def get_plan(plan_id: str, s: Session = Depends(get_session)) -> dict[str, Any]:
    p = s.get(Plan, plan_id)
    if not p:
        raise HTTPException(404, "plan not found")
    base = s.scalar(select(Plan).where(Plan.mission_id == p.mission_id, Plan.kind == "BASELINE"))
    decisions = [{"id": d.id, "action": d.action, "reviewer": d.reviewer, "comment": d.comment,
                  "modifications": d.modifications, "resulting_plan_id": d.resulting_plan_id, "outcome": d.outcome,
                  "created_at": d.created_at.isoformat()}
                 for d in s.scalars(select(Decision).where(Decision.mission_id == p.mission_id)
                                    .order_by(Decision.created_at))]
    ex = s.scalar(select(Execution).where(Execution.plan_id == p.id))
    return {"plan": _plan_dict(p), "baseline": _plan_dict(base), "decisions": decisions,
            "execution": {"id": ex.id, "released_by": ex.released_by, "status": ex.status,
                          "created_at": ex.created_at.isoformat(), "dispatch_list": ex.dispatch_list,
                          "impact": ex.impact} if ex else None}


class Modification(BaseModel):
    op_id: str
    machine_id: str | None = None
    start_hour: float | None = Field(default=None, ge=0)


class DecisionIn(BaseModel):
    action: Literal["APPROVE", "REJECT", "MODIFY"]
    reviewer: str = Field(min_length=1, max_length=100)
    comment: str = ""
    modifications: list[Modification] = []


@app.post("/api/plans/{plan_id}/decision")
def decide(plan_id: str, body: DecisionIn) -> dict[str, Any]:
    try:
        return approval_controller.decide(plan_id, body.action, body.reviewer, body.comment,
                                          [m.model_dump() for m in body.modifications])
    except approval_controller.ApprovalError as exc:
        raise HTTPException(exc.code, str(exc)) from exc


class ExecuteIn(BaseModel):
    actor: str = Field(min_length=1, max_length=100)


@app.post("/api/plans/{plan_id}/execute")
def execute(plan_id: str, body: ExecuteIn) -> dict[str, Any]:
    try:
        return approval_controller.execute(plan_id, body.actor)
    except approval_controller.ApprovalError as exc:
        raise HTTPException(exc.code, str(exc)) from exc


# ------------------------------------------------------------------ executions / audit
@app.get("/api/executions")
def executions(s: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return [{"id": e.id, "plan_id": e.plan_id, "mission_id": e.mission_id, "released_by": e.released_by,
             "status": e.status, "created_at": e.created_at.isoformat(), "impact": e.impact,
             "dispatch_list": e.dispatch_list}
            for e in s.scalars(select(Execution).order_by(Execution.created_at.desc()))]


@app.get("/api/audit")
def audit_log(limit: int = 200, mission_id: str | None = None, s: Session = Depends(get_session)) -> list[dict]:
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 2000))
    rows = list(s.scalars(q))
    if mission_id:
        plan_ids = {p.id for p in s.scalars(select(Plan).where(Plan.mission_id == mission_id))}
        rows = [r for r in rows if r.entity_id == mission_id or r.entity_id in plan_ids]
    return [{"id": r.id, "ts": r.ts.isoformat(), "actor": r.actor, "event": r.event, "entity_type": r.entity_type,
             "entity_id": r.entity_id, "details": r.details} for r in rows]


# ------------------------------------------------------------------ reports
def _report_data(s: Session, plan_id: str) -> dict[str, Any]:
    d = get_plan(plan_id, s)
    m = s.get(Mission, d["plan"]["mission_id"])
    info = _dataset(s, m.dataset_id).info.model_dump(mode="json")
    d["mission"] = _mission_dict(m)
    d["dataset_info"] = info
    d["audit"] = list(reversed(audit_log(2000, m.id, s)))
    return d


@app.get("/api/plans/{plan_id}/report.{fmt}")
def report(plan_id: str, fmt: Literal["pdf", "xlsx", "csv"], s: Session = Depends(get_session)) -> Response:
    d = _report_data(s, plan_id)
    if fmt == "pdf":
        data, mt = reports.build_pdf(d), "application/pdf"
    elif fmt == "xlsx":
        data, mt = reports.build_xlsx(d), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        data, mt = reports.build_csv(d), "text/csv"
    audit(s, "system", "REPORT_GENERATED", "plan", plan_id, {"format": fmt, "bytes": len(data)})
    s.commit()
    return Response(content=data, media_type=mt,
                    headers={"Content-Disposition": f'attachment; filename="optifact_{plan_id}.{fmt}"'})


@app.get("/api/docs/technical-description.pdf")
def technical_pdf() -> FileResponse:
    path = Path(settings.artifacts_dir) / "OPTIFACT_Technical_Description.pdf"
    if not path.exists():
        raise HTTPException(404, "run scripts/build_technical_pdf.py first")
    return FileResponse(path, media_type="application/pdf", filename=path.name)


# ------------------------------------------------------------------ static frontend (production build)
_dist = ROOT / "frontend" / "dist"
if _dist.exists():
    app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        f = _dist / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(_dist / "index.html")
