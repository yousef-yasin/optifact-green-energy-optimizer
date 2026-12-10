"""Terminate timed-out pre-approval agents before returning to the orchestrator."""
from __future__ import annotations

import os
import pickle
import subprocess
import sys
from pathlib import Path

from sqlalchemy.engine import make_url
from app.config import settings

BACKEND = Path(__file__).resolve().parents[1]


def run_agent(name, mission_id, sequence, state, timeout_s):  # noqa: ANN001, ANN201
    if timeout_s <= 0:
        raise ValueError("agent timeout must be positive")
    env = os.environ.copy()
    database_url = make_url(settings.database_url)
    if database_url.get_backend_name() == "sqlite":
        database = database_url.database
        if not database or database == ":memory:" or database.startswith("file:"):
            raise RuntimeError("Isolated agents require a file-backed SQLite database with a filesystem path")
        if not os.path.isabs(database):
            database_url = database_url.set(database=os.path.abspath(database))
    env["OPTIFACT_DATABASE_URL"] = database_url.render_as_string(hide_password=False)
    try:
        result = subprocess.run([sys.executable, "-m", "agents.agent_worker"], cwd=str(BACKEND),
                                input=pickle.dumps((name, mission_id, sequence, state), protocol=pickle.HIGHEST_PROTOCOL),
                                capture_output=True, timeout=timeout_s, check=True, env=env)
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(f"Agent {name} exceeded {timeout_s}s and its process was terminated") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"Agent {name} process failed: {exc.stderr.decode(errors='replace')[-1500:]}") from exc
    except OSError as exc:
        raise RuntimeError(f"Agent {name} process could not start: {exc}") from exc
    try:
        return pickle.loads(result.stdout)
    except (EOFError, pickle.UnpicklingError, AttributeError, ValueError) as exc:
        raise RuntimeError(f"Agent {name} returned an invalid worker response") from exc
