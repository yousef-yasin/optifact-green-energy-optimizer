"""Bounded subprocess execution for explicitly registered pure tools only."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

BACKEND = Path(__file__).resolve().parents[1]


def run_isolated(tool: str, payload: Any, timeout_s: float = 30) -> Any:
    if timeout_s <= 0:
        raise ValueError("timeout_s must be positive")
    try:
        result = subprocess.run([sys.executable, "-m", "agents.isolated_worker"], cwd=str(BACKEND),
                                input=json.dumps({"tool": tool, "payload": payload}, ensure_ascii=True),
                                capture_output=True, text=True, encoding="utf-8", timeout=timeout_s, check=True)
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(f"Isolated tool {tool} exceeded {timeout_s}s and was terminated") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"Isolated tool {tool} failed: {exc.stderr[-1000:]}") from exc
    return json.loads(result.stdout)
