import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_tmp = Path(tempfile.mkdtemp(prefix="optifact_test_"))
os.environ["OPTIFACT_DATABASE_URL"] = f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ["OPTIFACT_LLM_MODE"] = "off"
os.environ["OPTIFACT_EXTERNAL_TOOLS"] = "off"
sys.path.insert(0, str(ROOT / "backend"))

import pytest  # noqa: E402

from core.dataset_io import load_dataset  # noqa: E402


@pytest.fixture(scope="session")
def demo_ds():
    return load_dataset(ROOT / "datasets" / "demo_factory")


# ----------------------------------------------------------------------------- shared live API data
# Session-scoped so the (slow) CP-SAT missions run once for all contract / JSON-Schema tests.
from typing import Any  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402

from agents import approval_controller  # noqa: E402
from app import main  # noqa: E402


@pytest.fixture(scope="session")
def api_client():
    with TestClient(main.app) as c:
        yield c


@pytest.fixture(scope="session")
def world(api_client):
    """Run real missions and decisions, capturing raw (pre-contract) handler outputs of every POST."""
    raw: dict[str, Any] = {}
    mp = pytest.MonkeyPatch()
    orig_decide, orig_execute, orig_mdict = approval_controller.decide, approval_controller.execute, main._mission_dict

    def capture(key, fn):  # noqa: ANN001, ANN202
        def wrapper(*a, **kw):  # noqa: ANN002, ANN003, ANN202
            out = fn(*a, **kw)
            raw[key] = out
            return out
        return wrapper

    mp.setattr(main, "_mission_dict", capture("mission", orig_mdict))
    out: dict[str, Any] = {}
    try:
        def create(**body):  # noqa: ANN003, ANN202
            r = api_client.post("/api/missions", json={"run_async": False, "time_limit_s": 25, **body})
            assert r.status_code == 201, r.text
            return r.json(), raw["mission"]

        out["create"] = create(name="contract mission A", created_by="contract-test")
        mid = out["create"][0]["id"]
        pid = api_client.get(f"/api/missions/{mid}").json()["active_plan_id"]
        plan = api_client.get(f"/api/plans/{pid}").json()["plan"]
        target = next(k for k, v in plan["assignment"].items() if k.endswith("/FORM"))
        m, s = plan["assignment"][target]

        mp.setattr(approval_controller, "decide", capture("decide", orig_decide))
        mp.setattr(approval_controller, "execute", capture("execute", orig_execute))

        def post(key, url, body, status=200):  # noqa: ANN001, ANN202
            r = api_client.post(url, json=body)
            assert r.status_code == status, r.text
            return r.json(), raw[key]

        out["modify_invalid"] = post("decide", f"/api/plans/{pid}/decision", {
            "action": "MODIFY", "reviewer": "contract", "comment": "into maintenance",
            "modifications": [{"op_id": target, "machine_id": "IM-02", "start_hour": 33}]})
        assert out["modify_invalid"][0]["new_plan_status"] == "INVALID"
        out["modify_valid"] = post("decide", f"/api/plans/{pid}/decision", {
            "action": "MODIFY", "reviewer": "contract", "comment": "same slot",
            "modifications": [{"op_id": target, "machine_id": m, "start_hour": s * 0.25}]})
        new_pid = out["modify_valid"][0]["new_plan_id"]
        out["approve"] = post("decide", f"/api/plans/{new_pid}/decision",
                              {"action": "APPROVE", "reviewer": "contract", "comment": "ok"})
        out["execute"] = post("execute", f"/api/plans/{new_pid}/execute", {"actor": "contract"})

        out["create_b"] = create(name="contract mission B")
        pid_b = api_client.get(f"/api/missions/{out['create_b'][0]['id']}").json()["active_plan_id"]
        out["reject"] = post("decide", f"/api/plans/{pid_b}/decision",
                             {"action": "REJECT", "reviewer": "contract", "comment": "not today"})

        out["create_c"] = create(name="contract infeasible", scenario={"deadline_shift_hours": -26})
        out["ids"] = {"mission_a": mid, "plan_opt": pid, "plan_invalid": out["modify_invalid"][0]["new_plan_id"],
                      "plan_exec": new_pid, "mission_b": out["create_b"][0]["id"], "plan_rejected": pid_b,
                      "mission_c": out["create_c"][0]["id"]}
    finally:
        mp.undo()
    return out


@pytest.fixture(scope="session")
def pending_plan(api_client):
    """A freshly solved plan that stays PENDING_APPROVAL (tests must not decide on it successfully)."""
    r = api_client.post("/api/missions", json={"name": "contract pending", "run_async": False, "time_limit_s": 25})
    assert r.status_code == 201, r.text
    pid = api_client.get(f"/api/missions/{r.json()['id']}").json()["active_plan_id"]
    assert pid, "mission produced no approvable plan"
    return pid
