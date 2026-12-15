"""Verify the complete OPTIFACT lifecycle on a throw-away database, with the real agents, solver and API.

Starts its own server on a new SQLite file, then: load data -> mission -> eight agents -> CP-SAT -> independent
validation -> explanation -> approval gate -> approve -> execute -> audit -> exports, an infeasible mission, and a
changed and an invalid factory workbook. With --external the two public web services must really answer.
Each agent's recorded output is compared with figures recomputed here from the dataset and the plan; the first
mismatch stops the run. It never opens backend/optifact.db. All plant data is synthetic and the release is simulated.

Usage:  backend\\.venv\\Scripts\\python.exe scripts\\verify_e2e.py [--time-limit 30] [--workers 4]
                                                                 [--llm off|auto] [--require-llm] [--external] [--out DIR]
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
DONE = ("COMPLETED", "WARNING")
passed = 0


def check(ok: object, what: str) -> None:
    global passed
    if not ok:
        raise SystemExit(f"FAIL  {what}")
    passed += 1
    print(f"  ok  {what}")


def close(a: float, b: float, tol: float = 0.05) -> bool:
    return abs(a - b) <= tol


def start_server(db: Path, llm: str, log: Path, external: bool = False) -> tuple[subprocess.Popen, httpx.Client]:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "OPTIFACT_DATABASE_URL": f"sqlite:///{db.as_posix()}", "OPTIFACT_LLM_MODE": llm,
           "OPTIFACT_EXTERNAL_TOOLS": "auto" if external else "off"}
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
                            cwd=ROOT / "backend", env=env, stdout=log.open("wb"), stderr=subprocess.STDOUT)
    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=120)
    for _ in range(120):
        if proc.poll() is not None:
            break
        try:
            client.get("/api/health").raise_for_status()
            return proc, client
        except httpx.HTTPError:
            time.sleep(0.5)
    proc.kill()
    raise SystemExit(f"server did not start, see {log}")


def get(c: httpx.Client, url: str):  # noqa: ANN201
    r = c.get(url)
    r.raise_for_status()
    return r.json()


def follow(c: httpx.Client, mid: str) -> tuple[dict, dict]:
    """Poll until the mission ends, checking after every agent that the recorded order is the pipeline order."""
    seen = 0
    while True:
        t = get(c, f"/api/missions/{mid}/trace")
        done = [r for r in t["runs"] if r["status"] != "RUNNING"]
        for r in done[seen:]:
            print(f"      {r['seq']}. {r['agent']:<29} {r['status']:<9} {(r['duration_ms'] or 0) / 1000:6.1f} s  {(r['summary'] or '')[:105]}")
        seen = len(done)
        order = [t["pipeline"].index(r["agent"]) for r in t["runs"]]
        check_quiet(order == sorted(order) and sum(r["status"] == "RUNNING" for r in t["runs"]) <= 1, "agents run one at a time, in order")
        if t["mission"]["status"] not in ("CREATED", "RUNNING"):
            return t, get(c, f"/api/missions/{mid}")
        time.sleep(0.5)


def check_quiet(ok: object, what: str) -> None:
    if not ok:
        raise SystemExit(f"FAIL  {what}")


def verify_agents(ds: dict, trace: dict, plan: dict, base: dict) -> None:
    runs = {r["agent"]: r for r in trace["runs"]}
    check([r["agent"] for r in trace["runs"]] == trace["pipeline"] and len(runs) == 8, "all eight agents ran once, in pipeline order")
    check(all(r["status"] in DONE and r["tool_calls"] and r["finished_at"] for r in runs.values()), "every agent finished and recorded its tool calls")
    check(all(t["status"] == "OK" for r in runs.values() for t in r["tool_calls"]), "no recorded tool call failed")
    out = {k.replace(" Agent", ""): v["output"] for k, v in runs.items()}
    orders, machines = ds["orders"], {m["id"]: m for m in ds["machines"]}
    k, kb = plan["kpis"], base["kpis"]

    f = out["Factory Intelligence"]["model"]
    check((f["machines"], f["orders"], f["total_units_ordered"]) == (len(machines), len(orders), sum(o["quantity_units"] for o in orders)),
          f"1 Factory Intelligence: {f['machines']} machines, {f['orders']} orders, {f['total_units_ordered']:,} units match the dataset")
    q = out["Data Quality"]
    check(q["critical"] == 0 and q["records"]["invalid_count"] == 0 and q["quality_score"] == max(0, 100 - 25 * q["critical"] - 5 * q["warnings"]),
          f"2 Data Quality: {q['records']['valid_count']} records valid, score {q['quality_score']} follows its stated formula")
    e, prices = out["Energy Intelligence"], [t["price_jod_per_kwh"] for t in ds["tariff"]]
    check(close(e["tariff"]["peak_to_offpeak_ratio"], max(prices) / min(prices), 0.001), "3 Energy Intelligence: tariff ratio matches the dataset")
    check(e["bounds"]["process_kwh_lower_bound"] <= k["process_kwh"] and e["bounds"]["process_kwh_lower_bound"] <= kb["process_kwh"],
          f"3 Energy Intelligence: lower bound {e['bounds']['process_kwh_lower_bound']} kWh is not beaten by either plan")
    built = next(t["result"] for t in runs["Production Planning Agent"]["tool_calls"] if t["tool"] == "build_operations")
    ops = plan["schedule"]["operations"]
    check(built["operations"] == 2 * len(orders) == len(ops), f"4 Production Planning: {built['operations']} operations, all of them scheduled")
    s = plan["solver"]
    check("CP-SAT" in s["engine"] and s["status"] in ("OPTIMAL", "FEASIBLE") and s["num_variables"] > 100, f"5 Optimization: real {s['engine']} run, {s['num_variables']} variables")
    check(s["best_bound"] <= s["objective_value"] and out["Optimization"]["objective_value"] == s["objective_value"],
          f"5 Optimization: {s['status']}, objective {s['objective_value']:,} >= bound {s['best_bound']:,}, same in trace and saved plan")
    v = out["Independent Validation"]["optimized"]
    check(v["passed"] and v["summary"] == plan["validation"]["summary"] and len(plan["validation"]["checks"]) >= 12, f"6 Independent Validation: {v['summary']}")
    x = plan["explanation"]
    check(f"{kb['total_kwh']:.1f} kWh to {k['total_kwh']:.1f} kWh" in x["text"] or "does NOT fall" in x["text"], f"7 Decision Explanation: quotes the plan's own energy figures (source: {x['source']}, model: {x['model']})")
    check(out["Human Approval Controller"]["gate"] == "OPEN" and plan["status"] == "PENDING_APPROVAL", "8 Human Approval: plan saved, waiting for a person")

    # facts recomputed here, without the backend's evaluator or validator
    kwh = sum(o["run_kw"] * (o["end"] - o["start"]) * ds["info"]["slot_minutes"] / 60 for o in ops) + sum(c["kwh"] for c in plan["schedule"]["changeovers"])
    check(close(kwh, k["total_kwh"]), f"recomputed energy {kwh:,.1f} kWh equals the reported figure")
    check(close(sum(h["kwh"] * h["price"] for h in k["hourly_profile"]), k["electricity_cost_jod"], 0.5), f"recomputed cost equals the reported {k['electricity_cost_jod']} JOD")
    h = ds["info"]["slot_minutes"] / 60
    due = {o["id"]: o["due_hour"] for o in orders}
    check(all(o["end"] * h <= due[o["order_id"]] + 1e-9 for o in ops if o["stage"] == "FINISHING"), "recomputed: every order meets its due hour")
    busy = {m: sorted((o["start"], o["end"]) for o in ops if o["machine_id"] == m) for m in machines}
    check(all(a[1] <= b[0] for r in busy.values() for a, b in zip(r, r[1:])), "recomputed: no machine runs two jobs at once")
    check(not any(o["start"] * h < d["end_hour"] and d["start_hour"] < o["end"] * h for d in ds["downtimes"] for o in ops if o["machine_id"] == d["machine_id"]),
          "recomputed: no job runs during maintenance or unstaffed hours")


def verify_external(trace: dict, plan: dict, base: dict) -> None:
    calls = {t["tool"]: t for r in trace["runs"] for t in r["tool_calls"]}
    for tool, host in (("fetch_site_weather", "open-meteo.com"), ("fetch_grid_carbon_intensity", "ourworldindata.org")):
        t = calls.get(tool)
        check(t and t["status"] == "OK" and t["result"]["http_status"] == 200 and host in t["result"]["request_url"],
              f"external tool {tool}: {host} answered, {t and t['result']['bytes']} bytes, sha256 {t and t['result']['sha256'][:12]}...")
    factor = calls["fetch_grid_carbon_intensity"]["result"]["factor_kg_per_kwh"]
    for name, p in (("baseline", base), ("optimized", plan)):
        k = p["kpis"]
        check(k["co2e"] and close(k["co2e"]["kg"], k["total_kwh"] * factor), f"recomputed {name} CO2e {k['total_kwh'] * factor:,.1f} kg uses the fetched factor {factor}")
    check("Open-Meteo" in plan["explanation"]["text"], "the briefing relates the plan to the fetched weather")


def verify_new_data(c: httpx.Client, demo: dict, first: dict, a: argparse.Namespace) -> None:
    from openpyxl import load_workbook

    def send(change) -> httpx.Response:  # noqa: ANN001
        wb = load_workbook(io.BytesIO(c.get("/api/datasets/demo-plastics-plant/workbook.xlsx").content))
        change(wb)
        buf = io.BytesIO()
        wb.save(buf)
        return c.post("/api/datasets/import", files={"file": ("factory.xlsx", buf.getvalue())}, data={"created_by": "e2e judge"})

    before = get(c, "/api/datasets")
    bad = send(lambda wb: (wb["orders"].__setitem__("D2", -10), wb["orders"].__setitem__("B3", "NO-SUCH-PRODUCT")))
    check(bad.status_code == 422 and "SO-101" in bad.json()["detail"], f"a negative quantity is refused: {bad.json()['detail']}")
    bad = send(lambda wb: wb["orders"].__setitem__("B3", "NO-SUCH-PRODUCT"))
    check(bad.status_code == 422 and "NO-SUCH-PRODUCT" in bad.json()["detail"], f"an unknown product is refused: {bad.json()['detail']}")
    check(get(c, "/api/datasets") == before, "nothing was stored for the refused workbooks")
    half = demo["orders"][0]["quantity_units"] // 2
    r = send(lambda wb: wb["orders"].__setitem__("D2", half))
    check(r.status_code == 201, "a workbook with a halved first order is accepted as a new data set")
    ds_id = r.json()["dataset"]["id"]
    check(get(c, "/api/datasets/demo-plastics-plant") == demo, "the demo plant is unchanged")
    m = c.post("/api/missions", json={"name": "Changed input", "dataset_id": ds_id, "time_limit_s": a.time_limit, "workers": a.workers}).json()
    trace, d = follow(c, m["id"])
    check(d["status"] == "AWAITING_APPROVAL", "the mission on the changed data is awaiting approval")
    p = get(c, f"/api/plans/{d['active_plan_id']}")
    verify_agents(get(c, f"/api/datasets/{ds_id}"), trace, p["plan"], p["baseline"])
    k1, k2 = first["kpis"], p["plan"]["kpis"]
    check(k2["total_kwh"] < k1["total_kwh"] and k2["units_finished"] == k1["units_finished"] - (demo["orders"][0]["quantity_units"] - half),
          f"the changed input changes the result: {k1['total_kwh']:,.1f} -> {k2['total_kwh']:,.1f} kWh, {k1['units_finished']:,} -> {k2['units_finished']:,} units")


def verify_exports(c: httpx.Client, plan: dict, out: Path) -> None:
    from openpyxl import load_workbook
    from pypdf import PdfReader
    data = {}
    for fmt in ("csv", "xlsx", "pdf"):
        r = c.get(f"/api/plans/{plan['id']}/report.{fmt}")
        check(r.status_code == 200, f"{fmt.upper()} report downloads ({len(r.content):,} bytes)")
        data[fmt] = r.content
        (out / f"report.{fmt}").write_bytes(r.content)
    rows = list(csv.DictReader(data["csv"].decode("utf-8").splitlines()[1:]))
    check({r["op_id"] for r in rows} == set(plan["assignment"]), f"CSV lists the plan's {len(rows)} operations")
    wb = load_workbook(io.BytesIO(data["xlsx"]), read_only=True)
    kpi = {r[0]: r[2] for r in wb["KPIs"].iter_rows(min_row=2, values_only=True)}
    check(kpi["total_kwh"] == plan["kpis"]["total_kwh"], f"XLSX has {len(wb.sheetnames)} sheets and the plan's energy figure")
    text = "".join(p.extract_text() for p in PdfReader(io.BytesIO(data["pdf"])).pages)
    check(plan["id"] in text and "EXECUTED" in text and "NOT been approved" not in text, "PDF names the plan and its executed status")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--time-limit", type=float, default=30)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--llm", choices=("off", "auto"), default="off")
    ap.add_argument("--require-llm", action="store_true", help="fail unless a real model wrote the highlights")
    ap.add_argument("--external", action="store_true", help="also require real answers from Our World in Data and Open-Meteo")
    ap.add_argument("--out", type=Path, help="directory for the database, log, reports and evidence (default: a new temp directory)")
    a = ap.parse_args()
    out = (a.out or Path(tempfile.mkdtemp(prefix="optifact-e2e-"))).resolve()
    out.mkdir(parents=True, exist_ok=True)
    db = out / f"e2e-{time.strftime('%Y%m%d-%H%M%S')}.db"
    check(db.parent != ROOT / "backend" and not db.exists(), f"uses a new database: {db}")
    proc, c = start_server(db, "auto" if a.require_llm else a.llm, out / "server.log", a.external)
    try:
        with sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True) as con:
            check(con.execute("select count(*) from datasets").fetchone()[0] == 1, "the server created and seeded that database")
        health = get(c, "/api/health")
        print(f"\nOR-Tools {health['ortools']} | LLM: {health['llm']['detail']} ({health['llm']['model']})\n\n[1] Mission through the eight agents")
        ds = get(c, "/api/datasets/demo-plastics-plant")
        m = c.post("/api/missions", json={"name": "End-to-end verification", "time_limit_s": a.time_limit, "workers": a.workers, "created_by": "e2e planner"}).json()
        trace, detail = follow(c, m["id"])
        check(detail["status"] == "AWAITING_APPROVAL", f"mission {m['id']} is awaiting approval ({detail['error'] or 'no error'})")
        pid = detail["active_plan_id"]
        d = get(c, f"/api/plans/{pid}")
        plan, base = d["plan"], d["baseline"]
        verify_agents(ds, trace, plan, base)
        if a.external:
            verify_external(trace, plan, base)
        if a.require_llm:
            check(plan["explanation"]["source"] == "llm", f"the explanation used a real model call ({plan['explanation']['llm_detail']})")

        print("\n[2] Human approval gate")

        def decide(plan_id: str, **body) -> httpx.Response:  # noqa: ANN003
            return c.post(f"/api/plans/{plan_id}/decision", json={"reviewer": "e2e reviewer", **body})

        def execute(plan_id: str) -> httpx.Response:
            return c.post(f"/api/plans/{plan_id}/execute", json={"actor": "e2e shift lead"})
        check(execute(pid).status_code == 409 and not get(c, "/api/executions"), "execution before approval is refused (409) and nothing is released")
        check(decide(pid, action="REJECT", comment="").status_code == 422, "rejecting without a reason is refused (422)")
        op = next(o for o in plan["schedule"]["operations"] if o["stage"] == "FORMING")
        down = next(w for w in ds["downtimes"] if w["machine_id"] == op["machine_id"])
        r = decide(pid, action="MODIFY", comment="into downtime", modifications=[{"op_id": op["op_id"], "start_hour": down["start_hour"]}]).json()
        check(r["new_plan_status"] == "INVALID" and decide(r["new_plan_id"], action="APPROVE").status_code == 409, "an edit into a maintenance window fails validation and cannot be approved")
        check(get(c, f"/api/plans/{r['new_plan_id']}")["plan"]["explanation"]["comparison"] is None, "no savings are claimed for the invalid edit")
        check(decide(pid, action="APPROVE", comment="approved on a test database").json()["plan_status"] == "APPROVED", "approval is recorded")
        r2 = execute(pid)
        check(r2.status_code == 200 and r2.json()["dispatched_operations"] == len(plan["assignment"]), f"the approved plan is released: {len(plan['assignment'])} operations dispatched (simulated)")
        check(execute(pid).status_code == 409, "a second release is refused (409)")
        check(decide(r["new_plan_id"], action="MODIFY", comment="late edit", modifications=[{"op_id": op["op_id"], "start_hour": op["start"] * ds["info"]["slot_minutes"] / 60}]).status_code == 409,
              "a leftover draft cannot reopen a mission whose plan is already released (409)")

        print("\n[3] Persistence, audit and exports")
        after = get(c, f"/api/plans/{pid}")
        check(after["plan"]["status"] == "EXECUTED" and after["execution"]["impact"]["simulated"] is True and after["execution"]["released_by"] == "e2e shift lead", "the saved plan is EXECUTED, with who released it")
        events = [e["event"] for e in reversed(get(c, f"/api/audit?mission_id={m['id']}"))]
        want = ["MISSION_CREATED", "MISSION_STARTED", "PLAN_CREATED", "APPROVAL_REQUESTED", "MISSION_FINISHED", "EXECUTION_BLOCKED", "PLAN_MODIFIED", "DECISION_REFUSED", "PLAN_APPROVED", "PLAN_EXECUTED"]
        it = iter(events)
        check(all(w in it for w in want), f"the audit trail holds {len(events)} events in the right order")
        with sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True) as con:
            n = {t: con.execute(f"select count(*) from {t}").fetchone()[0] for t in ("missions", "agent_runs", "tool_calls", "plans", "decisions", "executions")}  # noqa: S608
        check(n["executions"] == 1 and n["missions"] == 1 and n["plans"] == 3, f"database rows: {n}")
        verify_exports(c, after["plan"], out)

        print("\n[4] A mission that cannot be met is reported as such")
        m2 = c.post("/api/missions", json={"name": "Deadlines 26 h earlier", "time_limit_s": 10, "workers": a.workers, "scenario": {"deadline_shift_hours": -26}}).json()
        t2, d2 = follow(c, m2["id"])
        check(d2["status"] in ("INFEASIBLE", "NO_SOLUTION") and d2["error"], f"mission ends {d2['status']}, with the reason: {(d2['error'] or '')[:160]}")
        check(all(p["status"] != "PENDING_APPROVAL" for p in d2["plans"]) and "Independent Validation Agent" not in [r["agent"] for r in t2["runs"]], "no plan is offered for approval and no validation is claimed")

        print("\n[5] New factory data: invalid, then changed")
        verify_new_data(c, ds, plan, a)

        rows = plan["explanation"]["comparison"]["rows"]
        print("\nBaseline -> optimized (simulated, synthetic data)")
        for r in rows:
            print(f"  {r['label']:<26}{r['unit']:<16}{r['baseline']:>10.2f} -> {r['optimized']:>10.2f}  {r['delta_pct'] if r['delta_pct'] is not None else '-'}%")
        (out / "evidence.json").write_text(json.dumps({"health": health, "trace": trace, "plan": after, "events": events, "infeasible": t2}, indent=1, ensure_ascii=False), encoding="utf-8")
        print(f"\n{passed} checks passed. Evidence: {out}")
    finally:
        c.close()
        proc.terminate()
        proc.wait(timeout=20)


if __name__ == "__main__":
    main()
