"""7. Decision Explanation Agent: grounded, number-exact explanation of the decision."""
from __future__ import annotations

from typing import Any

from . import external_tools
from .base import Agent, AgentOutcome, AgentStatus, MissionState
from .llm import phrase_with_llm
from .decision_evidence import decision_evidence, evidence_narrative

METRICS = [
    ("total_kwh", "Electricity consumption", "kWh"),
    ("electricity_cost_jod", "Electricity cost", "JOD"),
    ("peak_kwh", "Peak-period energy", "kWh"),
    ("max_demand_kw", "Maximum 15-min demand", "kW"),
    ("waste_kg", "Material waste", "kg"),
    ("energy_intensity_kwh_per_kg", "Energy intensity", "kWh/kg"),
    ("energy_intensity_kwh_per_1000_units", "Energy intensity", "kWh/1000 units"),
    ("material_yield_pct", "Material yield", "%"),
    ("changeover_count", "Changeovers", "count"),
    ("changeover_hours", "Changeover time", "h"),
    ("makespan_hours", "Makespan", "h"),
]


def compare(base: dict[str, Any], opt: dict[str, Any]) -> dict[str, Any]:
    rows = []
    for key, label, unit in METRICS:
        b, o = base[key], opt[key]
        rows.append({"key": key, "label": label, "unit": unit, "baseline": b, "optimized": o,
                     "delta": round(o - b, 4), "delta_pct": round((o - b) / b * 100, 2) if b else None})
    vol = (opt["total_kwh"] - base["total_kwh"]) * base["avg_price_jod_per_kwh"]
    timing = opt["total_kwh"] * (opt["avg_price_jod_per_kwh"] - base["avg_price_jod_per_kwh"])
    return {
        "rows": rows,
        "kwh_decomposition": {
            "process_kwh_delta": round(opt["process_kwh"] - base["process_kwh"], 3),
            "changeover_kwh_delta": round(opt["changeover_kwh"] - base["changeover_kwh"], 3),
        },
        "cost_decomposition": {
            "from_energy_volume_jod": round(vol, 3),
            "from_tariff_timing_jod": round(timing, 3),
            "total_delta_jod": round(opt["electricity_cost_jod"] - base["electricity_cost_jod"], 3),
        },
        "waste_decomposition": {
            "scrap_kg_delta": round(opt["scrap_kg"] - base["scrap_kg"], 3),
            "purge_kg_delta": round(opt["purge_kg"] - base["purge_kg"], 3),
        },
    }


def reassignments(base_a: dict[str, Any], opt_a: dict[str, Any], slot_h: float) -> list[dict[str, Any]]:
    out = []
    for op, (m, s) in sorted(opt_a.items()):
        if op in base_a:
            bm, bs = base_a[op]
            if bm != m or bs != s:
                out.append({"op": op, "baseline_machine": bm, "optimized_machine": m,
                            "baseline_start_h": bs * slot_h, "optimized_start_h": s * slot_h,
                            "machine_changed": bm != m})
    return out


def _pct(x: float | None) -> str:
    return "n/a" if x is None else f"{abs(x):.1f}%"


def narrative(solver: dict[str, Any], cmp: dict[str, Any], base: dict[str, Any], opt: dict[str, Any],
              validation: dict[str, Any], synthetic: bool) -> str:
    r = {row["key"]: row for row in cmp["rows"]}
    k, c, pk, w = r["total_kwh"], r["electricity_cost_jod"], r["peak_kwh"], r["waste_kg"]
    dec = cmp["cost_decomposition"]
    kd = cmp["kwh_decomposition"]
    lines = []
    if synthetic:
        lines.append("All figures are simulated on a synthetic demo dataset, not factory measurements.")
    status_txt = {"OPTIMAL": "proved this plan OPTIMAL for the stated objective",
                  "FEASIBLE": f"found a FEASIBLE plan within {solver['gap_pct']}% of its proven lower bound "
                              f"(not proven optimal)"}.get(solver["status"], solver["status"])
    lines.append(f"CP-SAT {status_txt} in {solver['wall_time_s']} s.")
    if k["delta"] < 0:
        lines.append(f"Electricity consumption falls from {k['baseline']:.1f} kWh to {k['optimized']:.1f} kWh "
                     f"({_pct(k['delta_pct'])} lower): process energy changes by {kd['process_kwh_delta']:.1f} kWh "
                     f"and changeover energy by {kd['changeover_kwh_delta']:.1f} kWh.")
    else:
        lines.append(f"Electricity consumption does NOT fall: {k['baseline']:.1f} kWh vs {k['optimized']:.1f} kWh "
                     f"({k['delta']:+.1f} kWh).")
    lines.append(f"Electricity cost moves from {c['baseline']:.2f} JOD to {c['optimized']:.2f} JOD "
                 f"({c['delta']:+.2f} JOD): {dec['from_energy_volume_jod']:+.2f} JOD from energy volume and "
                 f"{dec['from_tariff_timing_jod']:+.2f} JOD from tariff timing.")
    lines.append(f"Peak-period energy changes from {pk['baseline']:.1f} kWh to {pk['optimized']:.1f} kWh; "
                 f"material waste from {w['baseline']:.1f} kg to {w['optimized']:.1f} kg.")
    late = opt["late_orders"]
    lines.append(f"{opt['orders_on_time']} of {opt['orders_total']} orders finish on time"
                 + (f"; late: {', '.join(l['order_id'] for l in late)}." if late else "."))
    lines.append(f"Independent validation: {validation['summary']}.")
    if opt.get("co2e"):
        if base.get("co2e"):
            lines.append(f"Estimated CO2e changes from {base['co2e']['kg']} kg to {opt['co2e']['kg']} kg.")
        lines.append(f"Estimated CO2e {opt['co2e']['kg']} kg using {opt['co2e']['factor_kg_per_kwh']} kg/kWh "
                     f"({opt['co2e']['source']}).")
    else:
        lines.append("CO2e is not reported because no documented grid emission factor is configured.")
    return " ".join(lines)


def upstream_findings(facts: dict[str, Any], kpis: dict[str, Any]) -> str:
    """What the earlier agents established, related to the chosen plan. Absent facts are simply not mentioned."""
    lines = []
    group = (facts.get("capacity") or {}).get("bottleneck")
    if group:
        lines.append(f"Factory analysis: the most loaded machine group is {'/'.join(group['machines'])}, needing at "
                     f"least {group['load_pct']}% of its available hours.")
    quality = facts.get("data_quality")
    if quality:
        warnings = [i["message"] for i in quality["issues"] if i["severity"] == "WARNING"]
        lines.append(f"Data check: no critical issues, {len(warnings)} warning(s)"
                     + (f", e.g. {warnings[0]}." if warnings else "."))
    bound = ((facts.get("energy") or {}).get("bounds") or {}).get("process_kwh_lower_bound")
    if bound:
        lines.append(f"Energy analysis: process energy is {(kpis['process_kwh'] / bound - 1) * 100:.1f}% above the "
                     f"theoretical minimum of {bound} kWh, which ignores capacity, deadlines and changeovers.")
    return " ".join(lines)


def infeasible_narrative(solver: dict[str, Any], diag: dict[str, Any]) -> str:
    core = diag.get("core") or []
    struct = diag.get("structural_issues") or []
    txt = (f"CP-SAT returned {solver['status']} after {solver['wall_time_s']} s. No production plan is offered for "
           + ("approval because the constraints are infeasible. " if solver['status'] == 'INFEASIBLE'
              else "approval because no feasible plan was found; infeasibility has not been established. "))
    if struct:
        txt += "Structural conflicts: " + "; ".join(struct) + ". "
    if core:
        kind = ("an irreducible" if diag.get("core_is_minimal") else "a sufficient (possibly not minimal)")
        txt += (f"CP-SAT identified {kind} set of conflicting constraint groups: " + "; ".join(core)
                + ". At least one of them must be relaxed (e.g. negotiate a later due date or expedite the "
                "material delivery) before any plan can exist.")
    return txt


class ExplanationAgent(Agent):
    name = "Decision Explanation Agent"
    role = "Explains the decision using only verified, deterministic numbers (LLM optional, grounded)."

    def run(self, state: MissionState) -> AgentOutcome:
        synthetic = state.dataset.info.is_synthetic
        if not state.optimized:
            diag = state.facts.get("diagnosis", {})
            text = self.tool("explain_infeasibility", {"status": state.solver["status"]},
                             lambda: infeasible_narrative(state.solver, diag), lambda t: {"text": t})
            state.facts["explanation"] = {"text": text, "source": "deterministic"}
            return AgentOutcome(status=AgentStatus.COMPLETED, summary="Infeasibility explained.",
                                output={"text": text, "source": "deterministic"})
        if not state.baseline_eval:
            cmp = None
            text = (f"CP-SAT status {state.solver['status']}. The EDD baseline could not schedule every operation "
                    f"({', '.join(state.baseline['unscheduled'])}); no baseline comparison is possible. "
                    "The solver does not provide a causal reason for each machine or timing choice.")
        elif not state.baseline_eval.get("validation", {}).get("passed", False):
            cmp = None
            text = (f"CP-SAT status {state.solver['status']}. The baseline did not pass independent validation; "
                    "no baseline comparison is offered. The specific reasons for machine and timing choices "
                    "are not established by the solver result.")
        else:
            base, opt = state.baseline_eval["kpis"], state.optimized["kpis"]
            cmp = self.tool("compare_baseline_vs_optimized", {}, lambda: compare(base, opt))
            moves = self.tool("list_plan_changes", {}, lambda: reassignments(
                state.baseline_eval["assignment"], state.optimized["assignment"], state.problem.slot_hours),
                lambda r: {"changed_ops": len(r), "machine_changes": sum(x["machine_changed"] for x in r)})
            state.facts["comparison"] = cmp
            state.facts["changes"] = moves
            text = self.tool("compose_grounded_narrative", {"source": "deterministic"},
                             lambda: narrative(state.solver, cmp, base, opt, state.optimized["validation"], synthetic),
                             lambda t: {"text": t})
            text += (f" Compared with the baseline, {len(moves)} operations changed machine or start time; "
                     f"{sum(x['machine_changed'] for x in moves)} changed machine. These are observed changes, "
                     "not proof of why each choice was made. The solver does not provide a causal reason for "
                     "each machine or timing choice.")
        upstream = self.tool("relate_upstream_findings", {"facts": sorted(state.facts)},
                             lambda: upstream_findings(state.facts, state.optimized["kpis"]), lambda t: {"text": t})
        if upstream:
            text += " " + upstream
        if state.problem is not None and state.optimized.get("assignment"):
            evidence = self.tool("check_decision_alternatives", {"max_candidates": 24, "budget_s": 5},
                                 lambda: decision_evidence(state.problem, state.optimized["assignment"],
                                     state.config.weights, state.baseline_eval.get("assignment") if state.baseline_eval else None))
            state.facts["decision_evidence"] = evidence
            text += " " + evidence_narrative(evidence)
        weather = state.facts.get("weather")
        if weather:
            rel = self.tool("relate_plan_to_weather", {"kind": weather["kind"], "hours": weather["hours_covered"]},
                            lambda: external_tools.plan_against_weather(weather, state.optimized["kpis"]))
            state.facts["plan_weather"] = rel
            text += (f" Weather ({weather['service']}, {weather['kind']}): {weather['min_temperature_c']} to "
                     f"{weather['max_temperature_c']} °C; {rel['pct_in_sunny_hours']}% of the plan's energy falls in hours with "
                     f"at least {weather['thresholds']['sunny_w_m2']:.0f} W/m² of sunshine, and {rel['hot_production_hours']} "
                     f"production hours are at {weather['thresholds']['hot_c']:.0f} °C or hotter. This is information for the "
                     "reviewer; the optimization does not use the weather.")
        facts = {"comparison": cmp, "solver": {k: v for k, v in state.solver.items() if k != "assignment"},
                 "kpis": state.optimized["kpis"] if state.optimized else None, "text_numbers": text}
        llm = self.tool("llm_phrase_with_numeric_grounding", {"enabled_by_config": True},
                        lambda: phrase_with_llm(facts, text))
        expl = {"deterministic_text": text, "text": llm["text"], "source": llm["source"], "model": llm.get("model"),
                "llm_detail": llm.get("detail"), "comparison": cmp, "changes": state.facts.get("changes", [])}
        state.optimized["explanation"] = expl
        return AgentOutcome(status=AgentStatus.COMPLETED,
                            summary=f"Explanation generated ({llm['source']}; {llm.get('detail', '')}).",
                            output={"text": llm["text"], "source": llm["source"], "detail": llm.get("detail")})
