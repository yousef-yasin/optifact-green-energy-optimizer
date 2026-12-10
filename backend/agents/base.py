"""Agent runtime: explicit states, persisted runs and tool-call traces."""
from __future__ import annotations

import time
import traceback
import threading
from dataclasses import dataclass, field
from typing import Any, Callable

from pydantic import BaseModel

from app.db import AgentRun, SessionLocal, ToolCall, utcnow


class ToolRegistry:
    """Thread-safe inventory of tools actually invoked, grouped by agent."""
    def __init__(self) -> None:
        self._names: dict[str, set[str]] = {}
        self._lock = threading.Lock()

    def register(self, agent: str, tool: str) -> None:
        with self._lock:
            self._names.setdefault(agent, set()).add(tool)

    def snapshot(self) -> dict[str, list[str]]:
        with self._lock:
            return {agent: sorted(names) for agent, names in self._names.items()}


TOOL_REGISTRY = ToolRegistry()


class AgentStatus:
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    WARNING = "WARNING"  # completed, but with findings that need attention
    BLOCKED = "BLOCKED"  # completed its job and stopped the workflow (e.g. critical data issue)
    FAILED = "FAILED"  # raised an error
    SKIPPED = "SKIPPED"


class AgentOutcome(BaseModel):
    status: str
    summary: str
    output: dict[str, Any] = {}


@dataclass
class MissionState:
    mission_id: str
    dataset: Any
    config: Any
    problem: Any = None
    facts: dict[str, Any] = field(default_factory=dict)
    baseline: dict[str, Any] | None = None
    solver: dict[str, Any] | None = None
    plans: dict[str, str] = field(default_factory=dict)  # kind -> plan id
    optimized: dict[str, Any] | None = None  # {"assignment", "schedule", "kpis", "validation"}
    baseline_eval: dict[str, Any] | None = None


def _summarise(value: Any, depth: int = 0) -> Any:
    """Keep traces readable: truncate long lists / strings but keep numbers exact."""
    if isinstance(value, dict):
        return {k: _summarise(v, depth + 1) for k, v in list(value.items())[:40]}
    if isinstance(value, (list, tuple)):
        items = [_summarise(v, depth + 1) for v in list(value)[:25]]
        if len(value) > 25:
            items.append(f"... {len(value) - 25} more")
        return items
    if isinstance(value, str) and len(value) > 1500:
        return value[:1500] + "..."
    if isinstance(value, float):
        return round(value, 6)
    return value


class Agent:
    name: str = "Agent"
    role: str = ""

    def __init__(self, mission_id: str, seq: int) -> None:
        self.mission_id = mission_id
        self.seq = seq
        self.run_id: int | None = None
        self._tool_seq = 0

    # ------------------------------------------------------------ tool calls
    def tool(self, tool_name: str, args: dict[str, Any], fn: Callable[[], Any],
             summarise: Callable[[Any], Any] | None = None, *,
             retries: int = 0, retry_on: tuple[type[Exception], ...] = ()) -> Any:
        """Execute and trace each attempt. Retries require an explicitly safe, idempotent tool."""
        if retries < 0 or retries > 3 or (retries and not retry_on):
            raise ValueError("retries must be 0..3 and require explicit retryable exception types")
        for attempt in range(retries + 1):
            try:
                return self._tool_once(tool_name, args, fn, summarise)
            except retry_on:
                if attempt == retries:
                    raise
        raise RuntimeError("unreachable")

    def _tool_once(self, tool_name: str, args: dict[str, Any], fn: Callable[[], Any],
                   summarise: Callable[[Any], Any] | None = None) -> Any:
        """Execute a single attempt and persist its result, timing, or error."""
        TOOL_REGISTRY.register(self.name, tool_name)
        self._tool_seq += 1
        t0 = time.perf_counter()
        status, err, result = "OK", None, None
        try:
            result = fn()
            return result
        except Exception as exc:  # noqa: BLE001
            status, err = "ERROR", f"{type(exc).__name__}: {exc}"
            raise
        finally:
            ms = int((time.perf_counter() - t0) * 1000)
            stored = None
            if status == "OK":
                stored = _summarise(summarise(result) if summarise else result)
                if not isinstance(stored, dict):
                    stored = {"value": stored}
            with SessionLocal() as s:
                s.add(ToolCall(agent_run_id=self.run_id, seq=self._tool_seq, tool=tool_name,
                               arguments=_summarise(args), result=stored, status=status, duration_ms=ms,
                               error=err))
                s.commit()

    # ------------------------------------------------------------ lifecycle
    def execute(self, state: MissionState) -> AgentOutcome:
        with SessionLocal() as s:
            run = AgentRun(mission_id=self.mission_id, seq=self.seq, agent=self.name, status=AgentStatus.RUNNING,
                           started_at=utcnow())
            s.add(run)
            s.commit()
            self.run_id = run.id
        t0 = time.perf_counter()
        try:
            outcome = self.run(state)
        except Exception as exc:  # noqa: BLE001
            outcome = AgentOutcome(status=AgentStatus.FAILED, summary=f"{type(exc).__name__}: {exc}",
                                   output={"traceback": traceback.format_exc()[-3000:]})
        with SessionLocal() as s:
            run = s.get(AgentRun, self.run_id)
            run.status = outcome.status
            run.summary = outcome.summary
            run.output = _summarise(outcome.output)
            run.finished_at = utcnow()
            run.duration_ms = int((time.perf_counter() - t0) * 1000)
            if outcome.status == AgentStatus.FAILED:
                run.error = outcome.summary
            s.commit()
        return outcome

    def run(self, state: MissionState) -> AgentOutcome:  # pragma: no cover - abstract
        raise NotImplementedError
