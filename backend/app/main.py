"""OPTIFACT FastAPI application."""
from __future__ import annotations

import logging
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from agents import approval_controller
from agents.dataset_intake import DatasetRejected, check_dataset
from agents.llm import llm_status
from agents.mission_contract import MissionCompatibility, ReviewedMission, mission_snapshot, validate_mission
from agents.mission_interpreter import MissionDraft, MissionText, interpret_mission
from agents.orchestrator import AGENT_NAMES, AGENT_ROLES, run_mission, start_mission_async
from core.dataset_io import load_dataset
from core.dataset_workbook import MAX_FILE_BYTES, WorkbookError, read_workbook, write_workbook
from core.domain import FactoryDataset, MissionConfig
from core.problem import build_problem

from . import reports
from . import schemas as sc
from .config import ROOT, settings
from .db import (AgentRun, AuditLog, DatasetRow, Decision, Execution, Mission, Plan, ToolCall, audit,
                 get_session, init_db, new_id, SessionLocal, utcnow)
from .schemas import DatasetIn, DecisionIn, ExecuteIn, MissionCreate, Modification  # noqa: F401  (request models)

DEMO_ID = "demo-plastics-plant"
log = logging.getLogger("optifact.api")
_mission_gate = threading.RLock()  # makes "no other mission is active" and "register this one" a single step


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


def recover_interrupted(s: Session) -> None:
    """Close interrupted work without replaying potentially side-effecting tools."""
    for m in s.scalars(select(Mission).where(Mission.status.in_(["RUNNING", "CREATED"]))):
        m.status, m.error, m.current_agent = "FAILED", "interrupted by server restart", None
        for run in s.scalars(select(AgentRun).where(AgentRun.mission_id == m.id, AgentRun.status == "RUNNING")):
            run.status, run.error, run.summary = "FAILED", "interrupted by server restart", "interrupted by server restart"
            run.finished_at = utcnow()
            if run.started_at:
                run.duration_ms = max(0, int((run.finished_at - run.started_at).total_seconds() * 1000))
        audit(s, "system", "MISSION_FINISHED", "mission", m.id, {"status": "FAILED", "reason": "restart"})
    s.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):  # noqa: ANN201
    init_db()
    load_demo()
    with SessionLocal() as s:
        recover_interrupted(s)
    yield


app = FastAPI(title="OPTIFACT API", version="1.0.0", lifespan=lifespan,
              # stable, readable operationIds (= handler names) for generated API clients
              generate_unique_id_function=lambda route: route.name,
              # any endpoint can fail unexpectedly; see unhandled_error() below
              responses={500: {"model": sc.ErrorResponse,
                               "description": "Unexpected server error. `detail` carries an error reference "
                                              "for the server log; never a stack trace."}},
              description="The Green Industrial Decision Engine: agents + OR-Tools CP-SAT + human approval. "
                          "All bundled data is synthetic.")
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
                   allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    """Unhandled exceptions -> ErrorResponse contract. HTTPException (incl. deliberate 500s) and
    request-validation errors keep their own handlers and bodies. The client gets only an opaque
    reference; the traceback goes to the server log under the same reference."""
    ref = f"ERR-{uuid.uuid4().hex[:12]}"
    log.error("unhandled error %s on %s %s", ref, request.method, request.url.path, exc_info=exc)
    body = sc.ErrorResponse(detail=f"Internal server error (reference {ref}).")
    return JSONResponse(status_code=500, content=body.model_dump(mode="json"))


# ------------------------------------------------------------------ contract: documented error responses
def _err(code: int, description: str, model=sc.ErrorResponse) -> dict[int, dict[str, Any]]:  # noqa: ANN001
    return {code: {"model": model, "description": description}}


E404 = _err(404, "Referenced dataset, mission or plan does not exist.")
E409 = _err(409, "Request conflicts with the current state (e.g. approval gate, mission already running).")
E422 = _err(422, "Request does not match the declared schema.", sc.RequestValidationErrorResponse)
E422_RULE = _err(422, "Schema violation (list detail) or business-rule violation (string detail).",
                 sc.UnprocessableResponse)
E500 = _err(500, "Approval workflow failed unexpectedly.")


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
@app.get("/api/health", response_model=sc.HealthResponse)
def health() -> dict[str, Any]:
    import ortools
    return {"status": "ok", "ortools": ortools.__version__, "llm": llm_status(), "agents": AGENT_NAMES}


@app.get("/api/agents", response_model=list[sc.AgentInfo])
def agents() -> list[dict[str, str]]:
    return [{"name": n, "role": AGENT_ROLES[n]} for n in AGENT_NAMES]


# ------------------------------------------------------------------ datasets
@app.get("/api/datasets", response_model=list[sc.DatasetSummary])
def list_datasets(s: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return [{"id": r.id, "name": r.name, "is_synthetic": r.is_synthetic, "source": r.source}
            for r in s.scalars(select(DatasetRow))]


@app.get("/api/datasets/{dataset_id}", response_model=sc.DatasetDetail, responses={**E404, **E422})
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


def _store_dataset(s: Session, payload: dict[str, Any], created_by: str, source: str) -> dict[str, Any]:
    """Check user data and keep it as a NEW data set; existing data sets and their missions are never changed."""
    dataset_id = new_id("DS")
    try:
        ds, warnings = check_dataset(payload, dataset_id)
    except DatasetRejected as exc:
        raise HTTPException(422, str(exc)) from exc
    row = DatasetRow(id=dataset_id, name=ds.info.name[:200], is_synthetic=ds.info.is_synthetic, source=source[:300],
                     payload=ds.model_dump(mode="json"))
    s.add(row)
    audit(s, created_by, "DATASET_IMPORTED", "dataset", dataset_id,
          {"source": source, "orders": len(ds.orders), "machines": len(ds.machines), "warnings": len(warnings)})
    s.commit()
    return {"dataset": {"id": row.id, "name": row.name, "is_synthetic": row.is_synthetic, "source": row.source},
            "warnings": warnings}


@app.post("/api/datasets", status_code=201, response_model=sc.DatasetCreated, responses=E422_RULE)
def create_dataset(body: DatasetIn, s: Session = Depends(get_session)) -> dict[str, Any]:
    """Store factory data entered by a user. All problems are returned together, one per line."""
    return _store_dataset(s, body.dataset, body.created_by, f"Entered by {body.created_by}")


@app.post("/api/datasets/import", status_code=201, response_model=sc.DatasetCreated, responses=E422_RULE)
def import_dataset(file: UploadFile = File(...), created_by: str = Form("planner", min_length=1, max_length=100),
                   s: Session = Depends(get_session)) -> dict[str, Any]:
    """Store factory data from an Excel workbook (see GET /api/datasets/{id}/workbook.xlsx for the format)."""
    try:
        payload = read_workbook(file.file.read(MAX_FILE_BYTES + 1))
    except WorkbookError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _store_dataset(s, payload, created_by, f"Imported from {file.filename or 'a workbook'} by {created_by}")


@app.get("/api/datasets/{dataset_id}/workbook.xlsx", response_class=Response, responses={
    200: {"description": "The data set as an editable Excel workbook.", "content": {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
            {"schema": {"type": "string", "format": "binary"}}}}, **E404, **E422})
def dataset_workbook(dataset_id: str, s: Session = Depends(get_session)) -> Response:
    return Response(content=write_workbook(_dataset(s, dataset_id)),
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="optifact_factory_data.xlsx"'})


def _for_plant(dataset_id: str | None):  # noqa: ANN202
    """Missions of one plant: those on the data set itself and those on a reviewed-mission snapshot of it."""
    if dataset_id is None:
        return True
    return Mission.dataset_id.in_(select(DatasetRow.id).where(
        or_(DatasetRow.id == dataset_id, DatasetRow.source == f"Mission snapshot of {dataset_id}")))


@app.post("/api/datasets/demo/reset", response_model=sc.DatasetResetResponse)
def reset_demo() -> dict[str, str]:
    load_demo(reset=True)
    return {"status": "reloaded", "dataset_id": DEMO_ID}


# ------------------------------------------------------------------ overview
@app.get("/api/overview", response_model=sc.Overview, responses={**E404, **E422})
def overview(s: Session = Depends(get_session), dataset_id: str | None = None) -> dict[str, Any]:
    """The demo plant and all missions by default; with `dataset_id`, that plant and only its missions."""
    ds = _dataset(s, dataset_id or DEMO_ID)
    missions = list(s.scalars(select(Mission).where(_for_plant(dataset_id)).order_by(Mission.created_at.desc()).limit(10)))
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
@app.post("/api/missions/interpret", response_model=MissionDraft, responses=E422)
def interpret_mission_text(body: MissionText) -> MissionDraft:
    """Return an untrusted draft for human clarification; never run a mission."""
    return interpret_mission(body.request, use_llm=body.use_llm)


@app.post("/api/missions/review", response_model=MissionCompatibility, responses={**E404, **E422})
def review_mission(body: ReviewedMission, s: Session = Depends(get_session)) -> MissionCompatibility:
    """Check a planner's explicit mission against the supported solver contract."""
    return validate_mission(body, _dataset(s, body.dataset_id))


@app.post("/api/missions/reviewed", status_code=201, response_model=sc.Mission,
          responses={**E404, **E409, **E422_RULE})
def create_reviewed_mission(body: ReviewedMission, s: Session = Depends(get_session)) -> dict[str, Any]:
    dataset = _dataset(s, body.dataset_id)
    reviewed = validate_mission(body, dataset)
    if not reviewed.compatible:
        raise HTTPException(422, "; ".join(reviewed.issues))
    snapshot_id = new_id("DS")
    snapshot = mission_snapshot(body, dataset, snapshot_id)
    with _mission_gate:
        s.add(DatasetRow(id=snapshot_id, name=f"{dataset.info.name} (mission snapshot)",
                         is_synthetic=dataset.info.is_synthetic, source=f"Mission snapshot of {body.dataset_id}",
                         payload=snapshot.model_dump(mode="json")))
        audit(s, body.created_by, "MISSION_REVIEW_CONFIRMED", "dataset", snapshot_id,
              {"source_dataset_id": body.dataset_id, "order_ids": body.order_ids,
               "horizon_hours": body.horizon_hours,
               "hard_constraints": [c.model_dump(mode="json") for c in body.hard_constraints]})
        s.flush()
        m = _register_mission(MissionCreate(**reviewed.config.model_dump(), dataset_id=snapshot_id,
                                            created_by=body.created_by), s)
    return _run_registered(m, body.run_async, s)


def _register_mission(body: MissionCreate, s: Session) -> Mission:
    with _mission_gate:
        # CREATED counts as active: the worker thread has not marked the mission RUNNING yet
        if s.scalar(select(Mission).where(Mission.status.in_(["CREATED", "RUNNING"]))):
            raise HTTPException(409, "another mission is already running; wait for it to finish")
        cfg = MissionConfig.model_validate(body.model_dump(include=set(MissionConfig.model_fields)))
        m = Mission(id=new_id("MSN"), dataset_id=body.dataset_id, name=cfg.name, config=cfg.model_dump(mode="json"),
                    created_by=body.created_by)
        s.add(m)
        audit(s, body.created_by, "MISSION_CREATED", "mission", m.id, cfg.model_dump(mode="json"))
        s.commit()
        return m


def _run_registered(m: Mission, run_async: bool, s: Session) -> dict[str, Any]:
    if run_async:
        start_mission_async(m.id)
    else:
        run_mission(m.id)
    s.refresh(m)
    return _mission_dict(m)


@app.post("/api/missions", status_code=201, response_model=sc.Mission,
          responses={**E404, **E409, **E422})
def create_mission(body: MissionCreate, s: Session = Depends(get_session)) -> dict[str, Any]:
    _dataset(s, body.dataset_id)
    return _run_registered(_register_mission(body, s), body.run_async, s)


@app.get("/api/missions", response_model=list[sc.Mission], responses=E422)
def list_missions(s: Session = Depends(get_session), dataset_id: str | None = None) -> list[dict[str, Any]]:
    return [_mission_dict(m) for m in s.scalars(select(Mission).where(_for_plant(dataset_id))
                                                   .order_by(Mission.created_at.desc()))]


@app.get("/api/missions/{mission_id}", response_model=sc.MissionDetail, responses={**E404, **E422})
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


@app.get("/api/missions/{mission_id}/trace", response_model=sc.MissionTrace, responses={**E404, **E422})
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
@app.get("/api/plans/{plan_id}", response_model=sc.PlanDetail, responses={**E404, **E422})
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


@app.post("/api/plans/{plan_id}/decision", response_model=sc.DecisionResponse,
          responses={**E404, **E409, **E422_RULE, **E500})
def decide(plan_id: str, body: DecisionIn) -> dict[str, Any]:
    try:
        return approval_controller.decide(plan_id, body.action, body.reviewer, body.comment,
                                          [m.model_dump() for m in body.modifications])
    except approval_controller.ApprovalError as exc:
        raise HTTPException(exc.code, str(exc)) from exc


@app.post("/api/plans/{plan_id}/execute", response_model=sc.ExecuteResponse,
          responses={**E404, **E409, **E422, **E500})
def execute(plan_id: str, body: ExecuteIn) -> dict[str, Any]:
    try:
        return approval_controller.execute(plan_id, body.actor)
    except approval_controller.ApprovalError as exc:
        raise HTTPException(exc.code, str(exc)) from exc


# ------------------------------------------------------------------ executions / audit
@app.get("/api/executions", response_model=list[sc.ExecutionRecord])
def executions(s: Session = Depends(get_session)) -> list[dict[str, Any]]:
    return [{"id": e.id, "plan_id": e.plan_id, "mission_id": e.mission_id, "released_by": e.released_by,
             "status": e.status, "created_at": e.created_at.isoformat(), "impact": e.impact,
             "dispatch_list": e.dispatch_list}
            for e in s.scalars(select(Execution).order_by(Execution.created_at.desc()))]


@app.get("/api/audit", response_model=list[sc.AuditEntry], responses=E422)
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


@app.get("/api/plans/{plan_id}/report.{fmt}", response_class=Response, responses={
    200: {"description": "Plan report file (attachment).", "content": {
        "application/pdf": {"schema": {"type": "string", "format": "binary"}},
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
            {"schema": {"type": "string", "format": "binary"}},
        "text/csv": {"schema": {"type": "string"}}}},
    **E404, **E422})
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


@app.get("/api/docs/technical-description.pdf", response_class=FileResponse, responses={
    200: {"description": "Technical description PDF.",
          "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}},
    **_err(404, "The technical description PDF has not been generated.")})
def technical_pdf() -> FileResponse:
    path = Path(settings.artifacts_dir) / "OPTIFACT_Technical_Description.pdf"
    if not path.exists():
        raise HTTPException(404, "the technical description PDF is not part of this installation")
    return FileResponse(path, media_type="application/pdf", filename=path.name)


# ------------------------------------------------------------------ static frontend (production build)
_dist = ROOT / "frontend" / "dist"
_MAX_DECODE_ROUNDS = 4  # inspect percent-encoded, double- and triple-encoded forms of the path


def resolve_spa_file(dist: Path, path: str) -> Path | None:
    """Map the SPA catch-all ``path`` (Starlette has already percent-decoded it once) to a file to serve.

    Returns a real file inside ``dist``, or None to fall back to index.html (client-side route).
    Raises ValueError for any path that is malformed or would leave ``dist``: ``..`` segments
    (also when encoded or double-encoded), backslashes, absolute / drive / UNC paths, NUL and
    other control characters, and symlink or junction escapes (checked on the resolved path).
    """
    if not path:
        return None
    probe = path
    for _ in range(_MAX_DECODE_ROUNDS):
        if (probe.startswith("/") or "\\" in probe or ":" in probe
                or any(ord(c) < 32 or ord(c) == 127 for c in probe)
                or ".." in probe.split("/")):
            raise ValueError(f"unsafe SPA path {path!r}")
        decoded = unquote(probe)
        if decoded == probe:
            break
        probe = decoded
    else:
        raise ValueError(f"unsafe SPA path {path!r}")  # still encoded after several rounds
    try:
        root = dist.resolve(strict=True)
        target = (root / path).resolve()  # follows symlinks / junctions
        if target == root or not target.is_relative_to(root):
            raise ValueError(f"SPA path {path!r} resolves outside {root}")
        return target if target.is_file() else None
    except OSError as exc:  # invalid names on Windows (e.g. '<', '|'), too long, etc.
        raise ValueError(f"unsafe SPA path {path!r}") from exc


def install_spa(application: FastAPI, dist: Path) -> None:
    """Serve the production frontend build: hashed assets plus an index.html fallback for client routes."""
    application.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @application.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        try:
            f = resolve_spa_file(dist, path)
        except ValueError:
            log.warning("refused SPA path %r", path)
            raise HTTPException(status_code=404, detail="Not Found") from None
        return FileResponse(f or dist / "index.html")


if _dist.exists():
    install_spa(app, _dist)
