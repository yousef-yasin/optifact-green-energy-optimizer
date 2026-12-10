"""Serve a live agent demonstration on localhost:8011 with an isolated database.

Open /agent-demo and click Run. Uses real reviewed-mission, trace and plan APIs.
No approval or execution is performed; the demonstration verifies the approval gate.
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def main():
    with tempfile.TemporaryDirectory(prefix="optifact-live-demo-") as tmp:
        os.environ["OPTIFACT_DATABASE_URL"] = f"sqlite:///{(Path(tmp) / 'demo.db').as_posix()}"
        os.environ["OPTIFACT_LLM_MODE"] = "off"
        import uvicorn
        from fastapi.responses import HTMLResponse
        from fastapi.routing import APIRoute
        from app.main import app
        from app.db import engine

        def page():
            return HTMLResponse((ROOT / "scripts" / "agent_demo.html").read_text(encoding="utf-8"))

        app.router.routes.insert(0, APIRoute("/agent-demo", page, include_in_schema=False))
        try:
            uvicorn.run(app, host="127.0.0.1", port=8011)
        finally:
            engine.dispose()


if __name__ == "__main__":
    main()
