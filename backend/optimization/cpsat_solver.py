"""Google OR-Tools CP-SAT production scheduling model.

Flexible two-stage flow shop with:
  * machine choice per operation (optional intervals, exactly-one)
  * processing durations from routing rates and scrap
  * release times, hard delivery deadlines, horizon
  * forming -> finishing precedence with transfer lag
  * sequence-dependent changeovers (AddCircuit per forming machine), modelled as
    real machine-occupying intervals
  * maintenance / unstaffed windows (fixed intervals + start-domain pruning)
  * material inventory with timed deliveries
  * time-of-use electricity cost and peak energy (element constraints)
Objective: weighted sum of electricity cost, peak energy, kWh and waste (see objective.py).
"""
from __future__ import annotations

import math
import time
from typing import Any

from ortools.sat.python import cp_model

from core.domain import Weights
from core.problem import Problem

from .evaluator import Assignment
from .objective import arc_cost, option_constant, start_cost_table

STATUS = {
    cp_model.OPTIMAL: "OPTIMAL",
    cp_model.FEASIBLE: "FEASIBLE",
    cp_model.INFEASIBLE: "INFEASIBLE",
    cp_model.UNKNOWN: "UNKNOWN",
    cp_model.MODEL_INVALID: "MODEL_INVALID",
}


def _free(problem: Problem, mid: str, a: int, b: int) -> bool:
    return all(not (a < de and ds < b) for ds, de, _ in problem.downtime[mid])


class _Model:
    def __init__(self, problem: Problem, w: Weights, diagnose: bool = False) -> None:
        self.p = problem
        self.w = w
        self.diagnose = diagnose
        self.m = cp_model.CpModel()
        self.opt: dict[tuple[str, str], dict[str, Any]] = {}
        self.S: dict[str, cp_model.IntVar] = {}
        self.E: dict[str, cp_model.IntVar] = {}
        self.assumptions: dict[int, str] = {}  # literal index -> human readable constraint group
        self.structural_issues: list[str] = []
        self.objective_terms: list[Any] = []
        self.hint_vars: dict[tuple, Any] = {}  # every auxiliary var, keyed for complete warm starts
        self._build()

    # ------------------------------------------------------------------ build
    def _assume(self, label: str) -> cp_model.IntVar:
        lit = self.m.NewBoolVar(f"assume[{label}]")
        self.assumptions[lit.Index()] = label
        return lit

    def _build(self) -> None:
        p, m, w, H = self.p, self.m, self.w, self.p.horizon
        machine_iv: dict[str, list[Any]] = {mid: [] for mid in p.machine_stage}

        for op in p.operations:
            S = m.NewIntVar(0, H, f"S[{op.id}]")
            E = m.NewIntVar(0, H, f"E[{op.id}]")
            self.S[op.id], self.E[op.id] = S, E
            if op.stage == "FINISHING":
                latest_end = H if self.diagnose else op.due
            else:
                fin = p.op(f"{op.order_id}/FIN")
                min_fin = min((o.duration for o in fin.options), default=0)
                latest_end = H if self.diagnose else op.due - min_fin - p.lag
            lits = []
            for o in op.options:
                valid = [t for t in range(op.release, latest_end - o.duration + 1)
                         if _free(p, o.machine_id, t, t + o.duration)]
                if not valid:
                    continue
                pres = m.NewBoolVar(f"x[{op.id},{o.machine_id}]")
                s = m.NewIntVarFromDomain(cp_model.Domain.FromValues(valid), f"s[{op.id},{o.machine_id}]")
                iv = m.NewOptionalFixedSizeIntervalVar(s, o.duration, pres, f"iv[{op.id},{o.machine_id}]")
                m.Add(S == s).OnlyEnforceIf(pres)
                m.Add(E == s + o.duration).OnlyEnforceIf(pres)
                table = start_cost_table(p, o, w)
                c = m.NewIntVar(0, max(table), f"c[{op.id},{o.machine_id}]")
                m.AddElement(s, table, c)
                ce = m.NewIntVar(0, max(table), f"ce[{op.id},{o.machine_id}]")
                self.hint_vars[("c", op.id, o.machine_id)] = (c, ce, table)
                m.Add(ce == c).OnlyEnforceIf(pres)
                m.Add(ce == 0).OnlyEnforceIf(pres.Not())
                self.objective_terms.append(ce)
                self.objective_terms.append(option_constant(p, op, o, w) * pres)
                machine_iv[o.machine_id].append(iv)
                self.opt[(op.id, o.machine_id)] = {"x": pres, "s": s, "s0": valid[0], "d": o.duration, "op": op, "o": o}
                lits.append(pres)
            if not lits:
                self.structural_issues.append(
                    f"{op.id}: no machine has a downtime-free window between release "
                    f"h{op.release * p.slot_hours:.2f} and the latest allowed end h{latest_end * p.slot_hours:.2f}")
                m.AddBoolOr([])  # provably infeasible
                continue
            m.AddExactlyOne(lits)

        # precedence + deadlines
        for op in p.operations:
            if op.predecessor:
                m.Add(self.S[op.id] >= self.E[op.predecessor] + p.lag)
            if op.stage == "FINISHING":
                if self.diagnose:
                    lit = self._assume(f"deadline {op.order_id} (h{op.due * p.slot_hours:.2f})")
                    m.Add(self.E[op.id] <= op.due).OnlyEnforceIf(lit)
                else:
                    m.Add(self.E[op.id] <= op.due)

        # sequencing with sequence-dependent changeovers on forming machines
        for mid, stage in p.machine_stage.items():
            tasks = [(k[0], v) for k, v in self.opt.items() if k[1] == mid]
            if stage == "FORMING" and tasks:
                arcs = []
                empty = m.NewBoolVar(f"empty[{mid}]")
                arcs.append((0, 0, empty))
                self.hint_vars[("empty", mid)] = empty
                init = p.initial_product.get(mid)
                in_setup: dict[int, list[tuple[Any, int]]] = {i: [] for i in range(1, len(tasks) + 1)}
                for i, (oid_i, vi) in enumerate(tasks, start=1):
                    arcs.append((i, i, vi["x"].Not()))
                    first = m.NewBoolVar(f"first[{mid},{oid_i}]")
                    last = m.NewBoolVar(f"last[{mid},{oid_i}]")
                    arcs.append((0, i, first))
                    arcs.append((i, 0, last))
                    self.hint_vars[("arc", mid, None, oid_i)] = first
                    self.hint_vars[("arc", mid, oid_i, None)] = last
                    su = p.setup(init, vi["op"].product_id)
                    if su:
                        m.Add(vi["s"] >= su).OnlyEnforceIf(first)
                        in_setup[i].append((first, su))
                    ac = arc_cost(p, mid, init, vi["op"].product_id, w)
                    if ac:
                        self.objective_terms.append(ac * first)
                    for j, (oid_j, vj) in enumerate(tasks, start=1):
                        if i == j:
                            continue
                        lit = m.NewBoolVar(f"arc[{mid},{oid_i}->{oid_j}]")
                        arcs.append((i, j, lit))
                        self.hint_vars[("arc", mid, oid_i, oid_j)] = lit
                        su = p.setup(vi["op"].product_id, vj["op"].product_id)
                        m.Add(vj["s"] >= vi["s"] + vi["d"] + su).OnlyEnforceIf(lit)
                        if su:
                            in_setup[j].append((lit, su))
                        ac = arc_cost(p, mid, vi["op"].product_id, vj["op"].product_id, w)
                        if ac:
                            self.objective_terms.append(ac * lit)
                m.AddCircuit(arcs)
                # changeover intervals occupy the machine (cannot overlap maintenance)
                for i, (oid_i, vi) in enumerate(tasks, start=1):
                    if not in_setup[i]:
                        continue
                    size = sum(l * su for l, su in in_setup[i])
                    max_su = max(su for _, su in in_setup[i])
                    sz = m.NewIntVar(0, max_su, f"cosz[{mid},{oid_i}]")
                    m.Add(sz == size)
                    st = m.NewIntVar(-max_su, H, f"cost[{mid},{oid_i}]")
                    m.Add(st == vi["s"] - sz)
                    self.hint_vars[("co", mid, oid_i)] = (sz, st)
                    machine_iv[mid].append(
                        m.NewOptionalIntervalVar(st, sz, vi["s"], vi["x"], f"co[{mid},{oid_i}]"))
            for (a, b, _kind) in p.downtime[mid]:
                machine_iv[mid].append(m.NewFixedSizeIntervalVar(a, b - a, f"down[{mid},{a}]"))
            if machine_iv[mid]:
                m.AddNoOverlap(machine_iv[mid])

        # material inventory with timed deliveries (consumption drawn at forming start)
        if p.scenario.enforce_material_constraints:
            before: dict[tuple[str, int], Any] = {}
            for mat, points in p.material_avail.items():
                lit = self._assume(f"material {mat} availability") if self.diagnose else None
                for T, avail in points:
                    terms = []
                    for (oid, mid), v in self.opt.items():
                        q = v["o"].material_kg.get(mat, 0.0)
                        if q <= 0:
                            continue
                        grams = int(math.ceil(q * 1000))
                        if T >= H:
                            terms.append(grams * v["x"])
                            continue
                        key = (oid, T)
                        if key not in before:
                            b = m.NewBoolVar(f"before[{oid},{T}]")
                            m.Add(self.S[oid] < T).OnlyEnforceIf(b)
                            m.Add(self.S[oid] >= T).OnlyEnforceIf(b.Not())
                            before[key] = b
                            self.hint_vars[("before", oid, T)] = b
                        y = m.NewBoolVar(f"use[{oid},{mid},{mat},{T}]")
                        m.AddBoolAnd([v["x"], before[key]]).OnlyEnforceIf(y)
                        m.AddBoolOr([v["x"].Not(), before[key].Not()]).OnlyEnforceIf(y.Not())
                        self.hint_vars[("use", oid, mid, mat, T)] = y
                        terms.append(grams * y)
                    if terms:
                        ct = m.Add(sum(terms) <= int(math.floor(avail * 1000)))
                        if lit is not None:
                            ct.OnlyEnforceIf(lit)

        if not self.diagnose:  # diagnosis is a pure feasibility question
            m.Minimize(sum(self.objective_terms))

    # ------------------------------------------------------------------ hint
    def add_hint(self, assignment: Assignment) -> None:
        """Complete warm start (all auxiliaries) from a feasible plan, e.g. the baseline."""
        p, m = self.p, self.m
        hinted: set[int] = set()

        def h(var: Any, val: int) -> None:
            if var.Index() not in hinted:
                hinted.add(var.Index())
                m.AddHint(var, int(val))

        for oid, (mid, s) in assignment.items():
            if oid in self.S:
                d = p.op(oid).option(mid).duration
                h(self.S[oid], s)
                h(self.E[oid], s + d)
        for (oid, mid), v in self.opt.items():
            chosen = assignment.get(oid)
            on = bool(chosen and chosen[0] == mid)
            h(v["x"], on)
            s = chosen[1] if on else v["s0"]
            h(v["s"], s)
            c, ce, table = self.hint_vars[("c", oid, mid)]
            h(c, table[s])
            h(ce, table[s] if on else 0)
        # sequences per forming machine
        seqs: dict[str, list[str]] = {}
        for oid, (mid, s) in sorted(assignment.items(), key=lambda kv: kv[1][1]):
            seqs.setdefault(mid, []).append(oid)
        for key, var in self.hint_vars.items():
            if key[0] == "empty":
                h(var, not seqs.get(key[1]))
            elif key[0] == "arc":
                _, mid, a, b = key
                seq = seqs.get(mid, [])
                if a is None:
                    val = bool(seq) and seq[0] == b
                elif b is None:
                    val = bool(seq) and seq[-1] == a
                else:
                    val = any(seq[k] == a and seq[k + 1] == b for k in range(len(seq) - 1))
                h(var, val)
            elif key[0] == "co":
                _, mid, oid = key
                sz, st = var
                seq = seqs.get(mid, [])
                if oid in seq:
                    k = seq.index(oid)
                    prev = seq[k - 1] if k else None
                    prev_prod = p.op(prev).product_id if prev else p.initial_product.get(mid)
                    su = p.setup(prev_prod, p.op(oid).product_id)
                    s = assignment[oid][1]
                else:
                    su, s = 0, self.opt[(oid, mid)]["s0"]
                h(sz, su)
                h(st, s - su)
            elif key[0] == "before":
                _, oid, T = key
                h(var, assignment[oid][1] < T if oid in assignment else 0)
            elif key[0] == "use":
                _, oid, mid, _mat, T = key
                on = oid in assignment and assignment[oid][0] == mid and assignment[oid][1] < T
                h(var, on)


def solve(problem: Problem, weights: Weights, time_limit_s: float = 30.0, workers: int = 8,
          hint: Assignment | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    model = _Model(problem, weights)
    if hint:
        model.add_hint(hint)
    build_s = time.perf_counter() - t0
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit_s)
    solver.parameters.num_workers = int(workers)
    solver.parameters.random_seed = 42
    code = solver.Solve(model.m)
    status = STATUS.get(code, "UNKNOWN")
    proto = model.m.Proto()
    result: dict[str, Any] = {
        "engine": "Google OR-Tools CP-SAT",
        "status": status,
        "has_solution": status in ("OPTIMAL", "FEASIBLE"),
        "objective_value": None,
        "best_bound": None,
        "gap_pct": None,
        "wall_time_s": round(solver.WallTime(), 3),
        "build_time_s": round(build_s, 3),
        "time_limit_s": time_limit_s,
        "workers": workers,
        "num_variables": len(proto.variables),
        "num_constraints": len(proto.constraints),
        "num_conflicts": solver.NumConflicts(),
        "num_branches": solver.NumBranches(),
        "hint_used": bool(hint),
        "structural_issues": model.structural_issues,
        "assignment": {},
    }
    if result["has_solution"]:
        obj = solver.ObjectiveValue()
        bound = solver.BestObjectiveBound()
        result["objective_value"] = int(round(obj))
        result["best_bound"] = int(round(bound))
        result["gap_pct"] = round(abs(obj - bound) / max(1.0, abs(obj)) * 100.0, 3)
        assignment: Assignment = {}
        for (oid, mid), v in model.opt.items():
            if solver.BooleanValue(v["x"]):
                assignment[oid] = (mid, int(solver.Value(v["s"])))
        result["assignment"] = {k: [v[0], v[1]] for k, v in assignment.items()}
    return result


def diagnose_infeasibility(problem: Problem, weights: Weights, time_limit_s: float = 20.0) -> dict[str, Any]:
    """Explain infeasibility: deadlines / material groups become assumption literals.

    1. CP-SAT returns a sufficient infeasible subset of assumptions.
    2. Deletion-based minimisation drops every group whose removal keeps the set infeasible,
       giving an irreducible conflict (when each re-check finishes within its time budget).
    """
    t0 = time.perf_counter()
    model = _Model(problem, weights, diagnose=True)
    if model.structural_issues:
        return {"method": "structural pre-check", "core": [], "structural_issues": model.structural_issues}
    by_label = {v: k for k, v in model.assumptions.items()}

    def check(labels: list[str], limit: float) -> int:
        model.m.ClearAssumptions()
        model.m.AddAssumptions([model.m.GetBoolVarFromProtoIndex(by_label[x]) for x in labels])
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = max(0.5, limit)
        solver.parameters.num_workers = 1
        code = solver.Solve(model.m)
        check.last = solver  # type: ignore[attr-defined]
        return code

    code = check(list(by_label), time_limit_s)
    status = STATUS.get(code, "UNKNOWN")
    core: list[str] = []
    minimal = False
    if code == cp_model.INFEASIBLE:
        core = [model.assumptions[i] for i in check.last.SufficientAssumptionsForInfeasibility()]  # type: ignore[attr-defined]
        minimal = True
        for label in list(core):
            remaining = time_limit_s - (time.perf_counter() - t0)
            if remaining <= 0.5:
                minimal = False
                break
            trial = [x for x in core if x != label]
            if not trial:  # a single proven-infeasible group is irreducible by definition
                break
            c2 = check(trial, min(3.0, remaining))
            if c2 == cp_model.INFEASIBLE:
                core = trial
            elif c2 != cp_model.FEASIBLE:
                minimal = False
    return {"method": "CP-SAT assumption core + deletion-based minimisation", "status_with_assumptions": status,
            "core": core, "core_is_minimal": minimal, "structural_issues": [],
            "diagnosis_time_s": round(time.perf_counter() - t0, 3)}
