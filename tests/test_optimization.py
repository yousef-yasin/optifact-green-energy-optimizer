"""Solver correctness, baseline, validator and KPI semantics."""
import copy
import itertools

import pytest

from core.domain import Scenario, Weights
from core.problem import build_problem
from optimization.baseline import edd_baseline
from optimization.cpsat_solver import diagnose_infeasibility, solve
from optimization.evaluator import evaluate
from optimization.objective import arc_cost, objective_from_schedule, option_constant, start_cost_table
from optimization.validator import validate


def _tuple(a):
    return {k: tuple(v) for k, v in a.items()}


def test_dataset_is_labelled_synthetic(demo_ds):
    assert demo_ds.info.is_synthetic
    assert "SYNTHETIC" in demo_ds.info.data_notice.upper()
    assert demo_ds.info.grid_emission_factor_kg_per_kwh is None  # no undocumented CO2e factor


def test_baseline_is_valid(demo_ds):
    p = build_problem(demo_ds)
    b = edd_baseline(p)
    assert b["unscheduled"] == []
    v = validate(p, b["assignment"])
    assert v["passed"], [c for c in v["checks"] if not c["passed"]]


@pytest.fixture(scope="module")
def solved(demo_ds):
    p = build_problem(demo_ds)
    b = edd_baseline(p)
    r = solve(p, Weights(), time_limit_s=25, workers=8, hint=b["assignment"])
    return p, b, r


def test_demo_solves_and_validates(solved):
    p, b, r = solved
    assert r["status"] in ("OPTIMAL", "FEASIBLE")
    a = _tuple(r["assignment"])
    v = validate(p, a)
    assert v["passed"], [c for c in v["checks"] if not c["passed"]]
    sched, _ = evaluate(p, a)
    # the solver objective is exactly reproducible from the schedule
    assert objective_from_schedule(p, sched, Weights())["total"] == r["objective_value"]
    if r["status"] == "OPTIMAL":
        assert r["objective_value"] == r["best_bound"]
    else:
        assert r["best_bound"] <= r["objective_value"]


def test_optimized_not_worse_than_baseline_objective(solved):
    p, b, r = solved
    sb, _ = evaluate(p, b["assignment"])
    so, _ = evaluate(p, _tuple(r["assignment"]))
    w = Weights()
    assert objective_from_schedule(p, so, w)["total"] <= objective_from_schedule(p, sb, w)["total"]


def test_single_order_is_proven_optimal_by_enumeration(demo_ds):
    """Tiny instance: CP-SAT optimum must equal exhaustive enumeration."""
    ds = copy.deepcopy(demo_ds)
    ds.orders = [o for o in ds.orders if o.id == "SO-104"]
    p = build_problem(ds, Scenario(enforce_material_constraints=False))
    r = solve(p, Weights(), time_limit_s=20, workers=4)
    assert r["status"] == "OPTIMAL"
    form, fin = p.operations
    w = Weights()

    def free(mid, a, b):
        return a >= 0 and all(not (a < de and ds_ < b) for ds_, de, _ in p.downtime[mid])

    best = None
    for of, ofin in itertools.product(form.options, fin.options):
        su = p.setup(p.initial_product[of.machine_id], form.product_id)
        tf = start_cost_table(p, of, w)
        tp = start_cost_table(p, ofin, w)
        base = (option_constant(p, form, of, w) + option_constant(p, fin, ofin, w)
                + arc_cost(p, of.machine_id, p.initial_product[of.machine_id], form.product_id, w))
        for sf in range(max(form.release, su), p.horizon - of.duration + 1):
            if not free(of.machine_id, sf - su, sf + of.duration):
                continue
            for sp in range(sf + of.duration + p.lag, fin.due - ofin.duration + 1):
                if free(ofin.machine_id, sp, sp + ofin.duration):
                    val = base + tf[sf] + tp[sp]
                    best = val if best is None else min(best, val)
    assert best == r["objective_value"]
    a = _tuple(r["assignment"])
    assert validate(p, a)["passed"]
    sched, _ = evaluate(p, a)
    assert objective_from_schedule(p, sched, w)["total"] == best


def test_infeasible_is_reported_honestly(demo_ds):
    p = build_problem(demo_ds, Scenario(deadline_shift_hours=-26))
    r = solve(p, Weights(), time_limit_s=10, workers=8)
    assert r["status"] in ("INFEASIBLE", "UNKNOWN")
    assert r["has_solution"] is False and r["assignment"] == {}
    d = diagnose_infeasibility(p, Weights(), 20)
    assert d["core"] or d["structural_issues"]


def test_validator_catches_violations(demo_ds, solved):
    p, _, r = solved
    a = _tuple(r["assignment"])
    # overlap: put two forming ops on the same machine at the same time
    ops = [k for k in a if k.endswith("/FORM") and a[k][0] == "IM-02"]
    bad = dict(a)
    bad[ops[1]] = ("IM-02", a[ops[0]][1])
    assert not next(c for c in validate(p, bad)["checks"] if c["id"] == "C6")["passed"]
    # maintenance: IM-02 is down 32-38 h -> slot 128
    bad = dict(a)
    bad[ops[0]] = ("IM-02", 130)
    checks = {c["id"]: c for c in validate(p, bad)["checks"]}
    assert not checks["C7"]["passed"]
    # deadline: finish SO-101 at the very end
    bad = dict(a)
    m = bad["SO-101/FIN"][0]
    bad["SO-101/FIN"] = (m, 250)
    assert not {c["id"]: c for c in validate(p, bad)["checks"]}["C4"]["passed"]
    # eligibility: bottles cannot be made on an injection molder
    bad = dict(a)
    bad["SO-107/FORM"] = ("IM-01", a["SO-107/FORM"][1])
    assert not {c["id"]: c for c in validate(p, bad)["checks"]}["C2"]["passed"]


def test_material_shortage_detected(demo_ds):
    ds = copy.deepcopy(demo_ds)
    for m in ds.materials:
        if m.id == "HDPE":
            m.initial_stock_kg = 50
    ds.deliveries = [d for d in ds.deliveries if d.material_id != "HDPE"]
    p = build_problem(ds)
    r = solve(p, Weights(), time_limit_s=10, workers=8)
    assert r["status"] in ("INFEASIBLE", "UNKNOWN")
    d = diagnose_infeasibility(p, Weights(), 20)
    assert any("HDPE" in c for c in d["core"])


def test_cost_and_kwh_are_separate_metrics(demo_ds):
    """Shifting the same jobs in time changes cost, never kWh."""
    ds = copy.deepcopy(demo_ds)
    ds.orders = [o for o in ds.orders if o.id == "SO-104"]
    p = build_problem(ds, Scenario(enforce_material_constraints=False))
    a1 = {"SO-104/FORM": ("IM-02", 0), "SO-104/FIN": ("PK-01", 24 * 4 + 8 * 4)}    # off-peak forming
    a2 = {"SO-104/FORM": ("IM-02", 68), "SO-104/FIN": ("PK-01", 24 * 4 + 8 * 4)}   # forming through peak
    _, k1 = evaluate(p, a1)
    _, k2 = evaluate(p, a2)
    assert k1["total_kwh"] == k2["total_kwh"]
    assert k1["electricity_cost_jod"] < k2["electricity_cost_jod"]
    assert k1["peak_kwh"] < k2["peak_kwh"]


def test_co2e_only_with_documented_factor(demo_ds):
    p = build_problem(demo_ds)
    b = edd_baseline(p)
    _, k = evaluate(p, b["assignment"])
    assert k["co2e"] is None and "not computed" in k["co2e_status"]
    ds = copy.deepcopy(demo_ds)
    ds.info.grid_emission_factor_kg_per_kwh = 0.5
    p2 = build_problem(ds)
    _, k2 = evaluate(p2, b["assignment"])
    assert k2["co2e"] is None  # factor without a source is still refused
    ds.info.emission_factor_source = "test fixture factor (not a real grid factor)"
    _, k3 = evaluate(build_problem(ds), b["assignment"])
    assert k3["co2e"]["kg"] == pytest.approx(k3["total_kwh"] * 0.5, abs=0.01)
