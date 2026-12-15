"""8. Human Approval Controller: the only path from a plan to execution.

State machine (plan):  PENDING_APPROVAL --approve--> APPROVED --execute--> EXECUTED
                       PENDING_APPROVAL --reject---> REJECTED
                       PENDING_APPROVAL --modify---> SUPERSEDED  (+ new MODIFIED plan, revalidated:
                                                     PENDING_APPROVAL if valid, INVALID otherwise)
Nothing executes without an explicit APPROVE decision on a validated plan.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select, update

from app.db import AgentRun, Decision, Execution, Mission, Plan, SessionLocal, audit
from app.config import settings
from core.domain import FactoryDataset, MissionConfig

from .base import Agent, AgentOutcome, AgentStatus, MissionState
from .explanation_agent import compare
from .isolated import run_isolated


class ApprovalError(Exception):
    def __init__(self, message: str, code: int = 409) -> None:
        super().__init__(message)
        self.code = code


def _plan_payload(kind: str, ev: dict[str, Any], status: str, mission_id: str, solver=None, explanation=None,
                  version: int = 1, parent_id: str | None = None) -> Plan:  # noqa: ANN001
    return Plan(mission_id=mission_id, kind=kind, version=version, parent_id=parent_id, status=status,
                assignment={k: list(v) for k, v in ev["assignment"].items()}, schedule=ev["schedule"],
                kpis=ev["kpis"], validation=ev.get("validation", {}), solver=solver, explanation=explanation)


class ApprovalControllerAgent(Agent):
    name = "Human Approval Controller"
    role = "Persists plans, opens the human review gate and enforces approve / modify / reject."

    def run(self, state: MissionState) -> AgentOutcome:
        def persist() -> dict[str, Any]:
            with SessionLocal() as s:
                ids: dict[str, str] = {}
                if state.baseline_eval:
                    bp = _plan_payload("BASELINE", state.baseline_eval, "REFERENCE", state.mission_id)
                    s.add(bp)
                    s.flush()
                    ids["BASELINE"] = bp.id
                if state.optimized:
                    ok = state.optimized["validation"]["passed"]
                    solver = {k: v for k, v in state.solver.items() if k != "assignment"}
                    op = _plan_payload("OPTIMIZED", state.optimized, "PENDING_APPROVAL" if ok else "INVALID",
                                       state.mission_id, solver=solver,
                                       explanation=state.optimized.get("explanation"))
                    s.add(op)
                    s.flush()
                    ids["OPTIMIZED"] = op.id
                    audit(s, "system", "PLAN_CREATED", "plan", op.id,
                          {"status": op.status, "solver_status": solver["status"]})
                    if ok:
                        audit(s, "system", "APPROVAL_REQUESTED", "plan", op.id,
                              {"note": "Plan awaits explicit human decision before any execution"})
                s.commit()
                return ids

        ids = self.tool("persist_plans_and_open_review", {"mission_id": state.mission_id}, persist)
        state.plans = ids
        if state.optimized and state.optimized["validation"]["passed"]:
            return AgentOutcome(status=AgentStatus.COMPLETED, output={"plans": ids, "gate": "OPEN"},
                                summary=f"Plan {ids['OPTIMIZED']} is AWAITING HUMAN APPROVAL. Execution is locked.")
        return AgentOutcome(status=AgentStatus.BLOCKED, output={"plans": ids, "gate": "NO_APPROVABLE_PLAN"},
                            summary="No validated plan exists; approval and execution are impossible.")


# ---------------------------------------------------------------------------
# Decisions (invoked by the API, traced as Human Approval Controller runs)
# ---------------------------------------------------------------------------
def _next_seq(mission_id: str) -> int:
    with SessionLocal() as s:
        return (s.scalar(select(func.max(AgentRun.seq)).where(AgentRun.mission_id == mission_id)) or 0) + 1


def _decided_plan(s, mission_id: str) -> Plan | None:  # noqa: ANN001
    """The approved or released plan of a mission. Once it exists, no other draft may be reopened."""
    return s.scalar(select(Plan).where(Plan.mission_id == mission_id, Plan.status.in_(["APPROVED", "EXECUTED"])))


def _load_context(s, plan_id: str):  # noqa: ANN001
    plan = s.get(Plan, plan_id)
    if plan is None:
        raise ApprovalError(f"plan {plan_id} not found", 404)
    mission = s.get(Mission, plan.mission_id)
    from app.db import DatasetRow  # local import to avoid cycle
    ds = FactoryDataset.model_validate(s.get(DatasetRow, mission.dataset_id).payload)
    cfg = MissionConfig.model_validate(mission.config)
    return plan, mission, ds, cfg


def decide(plan_id: str, action: str, reviewer: str, comment: str,
           modifications: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    action = action.upper()
    if action not in ("APPROVE", "REJECT", "MODIFY"):
        raise ApprovalError(f"unknown action {action}", 422)
    if not reviewer.strip():
        raise ApprovalError("reviewer name is required for an auditable decision", 422)
    with SessionLocal() as s:
        plan, mission, ds, cfg = _load_context(s, plan_id)
        mission_id = mission.id

    class _Run(Agent):
        name = "Human Approval Controller"

        def run(self_inner, _state):  # noqa: ANN001, N805
            try:
                return _apply(self_inner, plan_id, action, reviewer, comment, modifications or [], ds, cfg)
            except ApprovalError as exc:
                return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": exc.code}, summary=str(exc))

    runner = _Run(mission_id, _next_seq(mission_id))
    outcome = runner.execute(MissionState(mission_id=mission_id, dataset=ds, config=cfg))
    if outcome.status == AgentStatus.FAILED:
        if outcome.output.get("http_code"):
            raise ApprovalError(outcome.summary, outcome.output["http_code"])
        raise ApprovalError(outcome.summary, 500)
    return outcome.output


def _apply(agent: Agent, plan_id: str, action: str, reviewer: str, comment: str,
           modifications: list[dict[str, Any]], ds: FactoryDataset, cfg: MissionConfig) -> AgentOutcome:
    def guard() -> dict[str, Any]:
        with SessionLocal() as s:
            plan = s.get(Plan, plan_id)
            latest = s.scalar(select(func.max(Plan.version)).where(Plan.mission_id == plan.mission_id,
                                                                    Plan.kind != "BASELINE",
                                                                    Plan.status != "INVALID"))
            decided = _decided_plan(s, plan.mission_id)
            allowed = plan.status == "PENDING_APPROVAL" or (action == "MODIFY" and plan.status == "INVALID"
                                                            and decided is None)
            return {"plan_status": plan.status, "already_decided_plan": decided.id if decided else None, "validation_passed": bool(plan.validation.get("passed")),
                    "is_latest_version": plan.version == latest or plan.status == "INVALID",
                    "decision_allowed": allowed}

    g = agent.tool("check_decision_preconditions", {"plan_id": plan_id, "action": action}, guard)
    if not g["decision_allowed"]:
        with SessionLocal() as s:
            audit(s, reviewer, "DECISION_REFUSED", "plan", plan_id, {"action": action, **g})
            s.commit()
        return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 409, **g},
                            summary=f"{action} refused: plan status is {g['plan_status']}"
                                    + (f" and plan {g['already_decided_plan']} of this mission is already decided"
                                       if g["already_decided_plan"] else ""))
    if action == "APPROVE" and not g["validation_passed"]:
        with SessionLocal() as s:
            audit(s, reviewer, "DECISION_REFUSED", "plan", plan_id, {"action": action, "reason": "validation failed"})
            s.commit()
        return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 409},
                            summary="APPROVE refused: plan has not passed independent validation")
    if action == "REJECT" and not comment.strip():
        return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 422},
                            summary="A reason (comment) is required to reject a plan")

    if action in ("APPROVE", "REJECT"):
        def record() -> dict[str, Any]:
            with SessionLocal() as s:
                changed = s.execute(update(Plan).where(Plan.id == plan_id, Plan.status == "PENDING_APPROVAL")
                                    .values(status="APPROVED" if action == "APPROVE" else "REJECTED"))
                if changed.rowcount != 1:
                    raise ApprovalError("Plan changed during review; reload before deciding", 409)
                plan = s.get(Plan, plan_id)
                mission = s.get(Mission, plan.mission_id)
                plan.status = "APPROVED" if action == "APPROVE" else "REJECTED"
                mission.status = plan.status
                d = Decision(plan_id=plan_id, mission_id=mission.id, action=action, reviewer=reviewer,
                             comment=comment, outcome=f"plan {plan.status}")
                s.add(d)
                audit(s, reviewer, f"PLAN_{plan.status}", "plan", plan_id, {"comment": comment})
                s.commit()
                return {"decision_id": d.id, "plan_id": plan_id, "plan_status": plan.status,
                        "mission_status": mission.status}
        res = agent.tool("record_human_decision", {"action": action, "reviewer": reviewer}, record)
        return AgentOutcome(status=AgentStatus.COMPLETED, output=res,
                            summary=f"{reviewer} {action.lower()}d plan {plan_id}"
                                    + (". Execution is now unlocked." if action == "APPROVE" else "."))

    # ---- MODIFY: apply edits, re-derive, re-validate independently
    if not modifications:
        return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 422},
                            summary="MODIFY requires at least one modification")
    with SessionLocal() as s:
        plan = s.get(Plan, plan_id)
        base_assign = dict(plan.assignment)
        parent_version = plan.version
        mission_id = plan.mission_id
        baseline = s.scalar(select(Plan).where(Plan.mission_id == mission_id, Plan.kind == "BASELINE"))
        used = plan.kpis.get("co2e")
        if used and not ds.info.co2e_enabled:  # keep the factor the mission fetched, so both plans stay comparable
            ds.info.grid_emission_factor_kg_per_kwh, ds.info.emission_factor_source = used["factor_kg_per_kwh"], used["source"]
        baseline_kpis = baseline.kpis if baseline and baseline.validation.get("passed") else None
    slot_min = ds.info.slot_minutes

    def apply_mods() -> dict[str, Any]:
        new = {k: tuple(v) for k, v in base_assign.items()}
        applied = []
        for mod in modifications:
            op_id = mod["op_id"]
            if op_id not in new:
                raise ValueError(f"unknown operation {op_id}")
            mid = mod.get("machine_id") or new[op_id][0]
            start_h = mod.get("start_hour")
            start = new[op_id][1] if start_h is None else int(round(float(start_h) * 60 / slot_min))
            new[op_id] = (mid, start)
            applied.append({"op_id": op_id, "machine_id": mid, "start_slot": start})
        return {"assignment": new, "applied": applied}

    try:
        mod = agent.tool("apply_modifications", {"count": len(modifications)}, apply_mods,
                         lambda r: {"applied": r["applied"]})
    except ValueError as exc:
        return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 422}, summary=str(exc))
    a = mod["assignment"]
    context = {"dataset": ds.model_dump(mode="json"), "config": cfg.model_dump(mode="json")}
    sched, kpis = agent.tool("rederive_schedule_and_kpis", {},
                             lambda: run_isolated("evaluate_assignment", {**context, "assignment": a},
                                                  timeout_s=settings.agent_timeout_s),
                             lambda r: {k: r[1][k] for k in ("total_kwh", "electricity_cost_jod", "peak_kwh",
                                                             "waste_kg")})
    ev = {"assignment": a, "schedule": sched, "kpis": kpis}
    val = agent.tool("revalidate_modified_plan", {},
                     lambda: run_isolated("validate_assignment", {**context, "plan": ev},
                                          timeout_s=settings.agent_timeout_s),
                     lambda r: {"passed": r["passed"], "summary": r["summary"],
                                "failed": [c["name"] for c in r["checks"] if not c["passed"]]})
    ev["validation"] = val
    # an invalid plan may, for example, run past the horizon and so look cheaper: never compare it with the baseline
    cmp = compare(baseline_kpis, kpis) if baseline_kpis and val["passed"] else None
    expl = {"text": (f"Human-modified plan (derived from version {parent_version}) by {reviewer}. "
                     f"Re-validated independently: {val['summary']}. "
                     + ("" if val["passed"] else "It violates hard constraints and cannot be approved. ")
                     + (f"Versus baseline: {kpis['total_kwh']:.1f} kWh vs {baseline_kpis['total_kwh']:.1f} kWh, "
                        f"{kpis['electricity_cost_jod']:.2f} JOD vs {baseline_kpis['electricity_cost_jod']:.2f} JOD."
                        if cmp else "")),
            "source": "deterministic", "comparison": cmp, "changes": mod["applied"]}

    def persist() -> dict[str, Any]:
        with SessionLocal() as s:
            locked = s.execute(update(Plan).where(Plan.id == plan_id, Plan.status == g["plan_status"])
                               .values(status=g["plan_status"]))
            if locked.rowcount != 1:
                raise ApprovalError("Plan changed during modification; reload before deciding", 409)
            if _decided_plan(s, mission_id):  # checked again now that this transaction holds the write lock
                raise ApprovalError("Another plan of this mission was decided meanwhile; reload", 409)
            parent = s.get(Plan, plan_id)
            mission = s.get(Mission, parent.mission_id)
            new_status = "PENDING_APPROVAL" if val["passed"] else "INVALID"
            vmax = s.scalar(select(func.max(Plan.version)).where(Plan.mission_id == mission.id)) or 1
            np_ = _plan_payload("MODIFIED", ev, new_status, mission.id, solver=parent.solver, explanation=expl,
                                version=vmax + 1, parent_id=parent.id)
            s.add(np_)
            s.flush()
            if val["passed"]:
                # exactly one plan may await approval: supersede every other pending/invalid draft
                for other in s.scalars(select(Plan).where(Plan.mission_id == mission.id, Plan.id != np_.id,
                                                          Plan.status.in_(["PENDING_APPROVAL", "INVALID"]))):
                    other.status = "SUPERSEDED"
                mission.status = "AWAITING_APPROVAL"
            d = Decision(plan_id=plan_id, mission_id=mission.id, action="MODIFY", reviewer=reviewer,
                         comment=comment, modifications=modifications, resulting_plan_id=np_.id,
                         outcome=("modified plan passed revalidation; awaiting approval" if val["passed"]
                                  else "modified plan FAILED revalidation; original plan still pending"))
            s.add(d)
            audit(s, reviewer, "PLAN_MODIFIED", "plan", np_.id,
                  {"parent": plan_id, "valid": val["passed"], "modifications": modifications, "comment": comment})
            s.commit()
            return {"decision_id": d.id, "new_plan_id": np_.id, "new_plan_status": new_status,
                    "validation_passed": val["passed"], "validation_summary": val["summary"],
                    "failed_checks": [c for c in val["checks"] if not c["passed"]]}

    res = agent.tool("persist_modified_plan", {"parent": plan_id}, persist,
                     lambda r: {k: v for k, v in r.items() if k != "failed_checks"})
    return AgentOutcome(status=AgentStatus.COMPLETED if val["passed"] else AgentStatus.WARNING, output=res,
                        summary=(f"Modified plan {res['new_plan_id']} "
                                 + ("passed revalidation and awaits approval." if val["passed"]
                                    else "failed revalidation; it cannot be approved.")))


def execute(plan_id: str, actor: str) -> dict[str, Any]:
    with SessionLocal() as s:
        plan, mission, ds, cfg = _load_context(s, plan_id)
        mission_id = mission.id

    class _Exec(Agent):
        name = "Human Approval Controller"

        def run(self_inner, _state):  # noqa: ANN001, N805
            def gate() -> dict[str, Any]:
                with SessionLocal() as s:
                    p = s.get(Plan, plan_id)
                    approved = s.scalar(select(Decision).where(Decision.plan_id == plan_id,
                                                               Decision.action == "APPROVE"))
                    return {"plan_status": p.status, "approval_decision_id": approved.id if approved else None,
                            "approved_by": approved.reviewer if approved else None}
            g = self_inner.tool("verify_explicit_approval", {"plan_id": plan_id}, gate)
            if g["plan_status"] != "APPROVED" or g["approval_decision_id"] is None:
                with SessionLocal() as s:
                    audit(s, actor, "EXECUTION_BLOCKED", "plan", plan_id, g)
                    s.commit()
                return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": 409, **g},
                                    summary=f"Execution blocked: plan status is {g['plan_status']}, "
                                            f"not APPROVED by a human")

            def release() -> dict[str, Any]:
                with SessionLocal() as s:
                    changed = s.execute(update(Plan).where(Plan.id == plan_id, Plan.status == "APPROVED")
                                        .values(status="EXECUTED"))
                    if changed.rowcount != 1:
                        raise ApprovalError("Plan is no longer approved for execution", 409)
                    p = s.get(Plan, plan_id)
                    if s.scalar(select(Execution).where(Execution.mission_id == p.mission_id)):
                        raise ApprovalError("This mission has already been released once", 409)
                    m = s.get(Mission, p.mission_id)
                    base = s.scalar(select(Plan).where(Plan.mission_id == m.id, Plan.kind == "BASELINE"))
                    t0 = ds.info.horizon_start
                    sm = ds.info.slot_minutes
                    dispatch = [{"op_id": o["op_id"], "machine_id": o["machine_id"], "product_id": o["product_id"],
                                 "quantity": o["quantity"],
                                 "start": (t0 + timedelta(minutes=o["start"] * sm)).isoformat(),
                                 "end": (t0 + timedelta(minutes=o["end"] * sm)).isoformat()}
                                for o in sorted(p.schedule["operations"], key=lambda r: (r["start"], r["machine_id"]))]
                    impact = {"simulated": True, "plan_kpis": {k: v for k, v in p.kpis.items() if k != "hourly_profile"},
                              "comparison": compare(base.kpis, p.kpis) if base and base.validation.get("passed") else None,
                              "note": "Simulated release of an approved plan on synthetic data. Impact figures "
                                      "are model estimates, not metered savings."}
                    ex = Execution(plan_id=p.id, mission_id=m.id, released_by=actor, dispatch_list=dispatch,
                                   impact=impact)
                    s.add(ex)
                    p.status = "EXECUTED"
                    m.status = "EXECUTED"
                    audit(s, actor, "PLAN_EXECUTED", "plan", p.id,
                          {"execution_id": ex.id, "approval_decision_id": g["approval_decision_id"]})
                    s.commit()
                    return {"execution_id": ex.id, "dispatched_operations": len(dispatch),
                            "plan_status": "EXECUTED"}
            try:
                res = self_inner.tool("release_dispatch_list_simulated", {"plan_id": plan_id}, release)
            except ApprovalError as exc:
                return AgentOutcome(status=AgentStatus.FAILED, output={"http_code": exc.code}, summary=str(exc))
            return AgentOutcome(status=AgentStatus.COMPLETED, output=res,
                                summary=f"Approved plan released for (simulated) execution: "
                                        f"{res['dispatched_operations']} operations dispatched.")

    runner = _Exec(mission_id, _next_seq(mission_id))
    outcome = runner.execute(MissionState(mission_id=mission_id, dataset=ds, config=cfg))
    if outcome.status == AgentStatus.FAILED:
        raise ApprovalError(outcome.summary, outcome.output.get("http_code", 500))
    return outcome.output
