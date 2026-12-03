"""End-to-end demo against a RUNNING OPTIFACT API (default http://127.0.0.1:8010).

Runs the complete workflow and saves real reports into artifacts/demo_reports/:
  mission -> 8 agents -> CP-SAT -> validation -> approval gate checks -> modify (invalid, then valid)
  -> approve -> execute -> PDF/XLSX/CSV reports, plus an infeasible stress-test mission.

Usage:  backend\\.venv\\Scripts\\python.exe scripts\\run_demo.py [--api URL] [--time-limit 30]
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts" / "demo_reports"


def wait_mission(c: httpx.Client, mid: str) -> dict:
    last = None
    while True:
        m = c.get(f"/api/missions/{mid}").json()
        if m["current_agent"] != last and m["current_agent"]:
            print(f"   ... {m['current_agent']}")
            last = m["current_agent"]
        if m["status"] not in ("CREATED", "RUNNING"):
            return m
        time.sleep(1)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default="http://127.0.0.1:8010")
    ap.add_argument("--time-limit", type=float, default=30)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    c = httpx.Client(base_url=a.api, timeout=120)
    h = c.get("/api/health").json()
    print(f"API ok | OR-Tools {h['ortools']} | LLM: {h['llm']['detail']}")

    print("\n[1] Launching balanced green mission")
    m = c.post("/api/missions", json={"name": "Demo: balanced green plan", "time_limit_s": a.time_limit,
                                      "created_by": "demo planner"}).json()
    m = wait_mission(c, m["id"])
    print(f"   mission {m['id']} -> {m['status']}")
    if m["status"] != "AWAITING_APPROVAL":
        print("   ERROR:", m["error"])
        return 1
    trace = c.get(f"/api/missions/{m['id']}/trace").json()
    for r in trace["runs"]:
        print(f"   [{r['status']:9}] {r['agent']:30} {len(r['tool_calls'])} tools  {r['summary'][:110]}")
    pid = m["active_plan_id"]
    d = c.get(f"/api/plans/{pid}").json()
    plan, base = d["plan"], d["baseline"]
    s = plan["solver"]
    print(f"\n   Solver: {s['status']} objective={s['objective_value']} bound={s['best_bound']} gap={s['gap_pct']}% "
          f"time={s['wall_time_s']}s vars={s['num_variables']} cons={s['num_constraints']}")
    print(f"   Validation: {plan['validation']['summary']}")
    for row in plan["explanation"]["comparison"]["rows"]:
        print(f"   {row['label']:28} {row['unit']:15} base {row['baseline']:>10.2f}  opt {row['optimized']:>10.2f}  "
              f"({row['delta_pct'] if row['delta_pct'] is not None else '-'}%)")

    print("\n[2] Approval gate: execute before approval")
    r = c.post(f"/api/plans/{pid}/execute", json={"actor": "shift lead"})
    print(f"   -> HTTP {r.status_code}: {r.json()['detail']}")
    assert r.status_code == 409

    print("\n[3] Modify: move an IM-02 job into its maintenance window (must fail revalidation)")
    target = next(k for k, v in plan["assignment"].items() if k.endswith("/FORM") and v[0] == "IM-02")
    r = c.post(f"/api/plans/{pid}/decision", json={"action": "MODIFY", "reviewer": "demo planner",
               "comment": "test maintenance slot", "modifications": [{"op_id": target, "machine_id": "IM-02",
                                                                     "start_hour": 33}]}).json()
    print(f"   -> new plan {r['new_plan_id']} {r['new_plan_status']}: {r['validation_summary']}")
    for f in r["failed_checks"]:
        print(f"      FAIL {f['id']} {f['name']}: {f['violations'][:2]}")

    print("\n[4] Modify: reassign the finishing of one order to the low-power pack line PK-02 at the same time")
    fin = next(o for o in plan["schedule"]["operations"] if o["stage"] == "FINISHING" and o["machine_id"] == "PK-01")
    r = c.post(f"/api/plans/{pid}/decision", json={"action": "MODIFY", "reviewer": "demo planner",
               "comment": "planner prefers PK-02", "modifications": [{"op_id": fin["op_id"], "machine_id": "PK-02",
                                                                     "start_hour": fin["start"] * 0.25}]}).json()
    print(f"   -> new plan {r['new_plan_id']} {r['new_plan_status']}: {r['validation_summary']}")
    approve_id = r["new_plan_id"] if r["validation_passed"] else pid
    if not r["validation_passed"]:
        for f in r["failed_checks"]:
            print(f"      FAIL {f['id']} {f['name']}: {f['violations'][:2]}")
        print("   (modification rejected by validator; the original plan remains the one under review)")

    print(f"\n[5] Approve plan {approve_id}")
    r = c.post(f"/api/plans/{approve_id}/decision", json={"action": "APPROVE", "reviewer": "plant manager",
                                                         "comment": "approved for demo"})
    print(f"   -> {r.json()}")
    print("\n[6] Execute (simulated release)")
    r = c.post(f"/api/plans/{approve_id}/execute", json={"actor": "shift lead"}).json()
    print(f"   -> {r}")

    print("\n[7] Reports")
    for fmt in ("pdf", "xlsx", "csv"):
        data = c.get(f"/api/plans/{approve_id}/report.{fmt}").content
        p = OUT / f"OPTIFACT_demo_plan_report.{fmt}"
        p.write_bytes(data)
        print(f"   saved {p.relative_to(ROOT)} ({len(data):,} bytes)")
    (OUT / "demo_trace.json").write_text(json.dumps(trace, indent=2), encoding="utf-8")

    print("\n[8] Stress test: deadlines 26 h earlier (honest infeasibility)")
    m2 = c.post("/api/missions", json={"name": "Demo: stress test (deadlines -26 h)", "time_limit_s": 15,
                                       "scenario": {"deadline_shift_hours": -26}, "created_by": "demo planner"}).json()
    m2 = wait_mission(c, m2["id"])
    print(f"   mission {m2['id']} -> {m2['status']}")
    print(f"   {(m2['error'] or '')[:600]}")
    print("\nDemo complete. All data synthetic; all results simulated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
