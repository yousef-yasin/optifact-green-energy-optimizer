"""Run a self-contained synthetic mission and save its real execution trace.

Usage: backend/.venv/Scripts/python.exe scripts/agent_demo.py
The isolated temporary database avoids modifying the user's live missions.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="optifact-agent-demo-") as tmp:
        os.environ["OPTIFACT_DATABASE_URL"] = f"sqlite:///{(Path(tmp) / 'demo.db').as_posix()}"
        os.environ["OPTIFACT_LLM_MODE"] = "off"
        from fastapi.testclient import TestClient
        from app.main import app
        from app.db import engine

        with TestClient(app) as client:
            response = client.post("/api/missions", json={"name": "Agent demonstration", "run_async": False,
                                                          "time_limit_s": 30, "created_by": "demo"})
            response.raise_for_status()
            mission = response.json()
            if mission["status"] != "AWAITING_APPROVAL":
                raise RuntimeError(f"Mission did not reach approval: {mission['status']} {mission['error']}")
            mid = mission["id"]
            trace = client.get(f"/api/missions/{mid}/trace")
            trace.raise_for_status()
            details = client.get(f"/api/missions/{mid}").json()
            plan = client.get(f"/api/plans/{details['active_plan_id']}").json()["plan"]
            assert plan["validation"]["passed"] and plan["status"] == "PENDING_APPROVAL"
            blocked = client.post(f"/api/plans/{plan['id']}/execute", json={"actor": "demo"})
            assert blocked.status_code == 409
            proof = {"notice": "Synthetic data; simulated results. No approval or execution performed.",
                     "mission": mission, "trace": trace.json(), "plan": plan,
                     "pre_approval_execution_http_status": blocked.status_code}
            output = ROOT / "artifacts" / "agent_demo_trace.json"
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(json.dumps(proof, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"Mission {mid}: {mission['status']}; {len(proof['trace']['runs'])} agent runs")
            for run in proof["trace"]["runs"]:
                print(f"{run['agent']}: {run['status']} ({len(run['tool_calls'])} tool calls)")
            print(f"Validation: {plan['validation']['summary']}; pre-approval execution: HTTP {blocked.status_code}")
            print(f"Saved {output}")
        engine.dispose()


if __name__ == "__main__":
    main()
