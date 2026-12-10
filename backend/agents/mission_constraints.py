"""Planner-confirmed hard constraints compiled into immutable solver inputs."""
from __future__ import annotations

import math
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from core.domain import Downtime, FactoryDataset


class Constraint(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class OrderWindow(Constraint):
    kind: Literal["order_window"]
    order_id: str = Field(min_length=1)
    earliest_start_hour: float | None = Field(default=None, ge=0)
    latest_finish_hour: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def has_bound(self):
        if self.earliest_start_hour is None and self.latest_finish_hour is None:
            raise ValueError("An order window needs at least one bound")
        return self


class MachineUnavailable(Constraint):
    kind: Literal["machine_unavailable"]
    machine_id: str = Field(min_length=1)
    start_hour: float = Field(ge=0)
    end_hour: float = Field(gt=0)

    @model_validator(mode="after")
    def ordered_window(self):
        if self.end_hour <= self.start_hour:
            raise ValueError("end_hour must be after start_hour")
        return self


class ExcludeMachines(Constraint):
    kind: Literal["exclude_machines"]
    machine_ids: list[str] = Field(min_length=1)


class AvoidPeak(Constraint):
    kind: Literal["avoid_peak"]


HardConstraint = Annotated[OrderWindow | MachineUnavailable | ExcludeMachines | AvoidPeak,
                           Field(discriminator="kind")]


def compile_constraints(dataset: FactoryDataset, constraints: list[HardConstraint],
                        deadline_shift: float = 0) -> FactoryDataset:
    """Tighten a copy; union downtime on the slot grid to avoid overlapping fixed intervals.

    Hours are relative to horizon_start. Peak avoidance covers processing and
    changeovers, not standby electricity. Existing factory limits are never relaxed.
    """
    ds = dataset.model_copy(deep=True)
    orders = {o.id: o for o in ds.orders}
    machines = {m.id for m in ds.machines}
    H, step = ds.info.horizon_hours, ds.info.slot_minutes / 60
    for d in ds.downtimes:
        if d.machine_id not in machines or d.end_hour <= d.start_hour:
            raise ValueError("Source dataset has invalid downtime; repair it before compiling mission constraints.")
    intervals = [(d.machine_id, d.start_hour, d.end_hour, d.kind, d.description) for d in ds.downtimes]
    for c in constraints:
        if isinstance(c, OrderWindow):
            if c.order_id not in orders:
                raise ValueError(f"Constraint references unselected or unknown order: {c.order_id}")
            if deadline_shift:
                raise ValueError("Use explicit order windows with deadline_shift_hours=0 to avoid conflicting deadlines.")
            o = orders[c.order_id]
            if c.earliest_start_hour is not None:
                o.release_hour = max(o.release_hour, c.earliest_start_hour)
            if c.latest_finish_hour is not None:
                o.due_hour = min(o.due_hour, c.latest_finish_hour)
            if math.ceil(o.release_hour / step - 1e-9) >= math.floor(min(H, o.due_hour) / step + 1e-9):
                raise ValueError(f"Order {o.id} has no time between its reviewed release and deadline on the slot grid.")
        elif isinstance(c, MachineUnavailable):
            if c.machine_id not in machines:
                raise ValueError(f"Unknown machine: {c.machine_id}")
            if c.start_hour >= H or c.end_hour > H:
                raise ValueError("Machine unavailability must lie inside the reviewed horizon.")
            intervals.append((c.machine_id, c.start_hour, c.end_hour, "UNSTAFFED", "Reviewed mission restriction"))
        elif isinstance(c, ExcludeMachines):
            unknown = set(c.machine_ids) - machines
            if unknown:
                raise ValueError("Unknown machines: " + ", ".join(sorted(unknown)))
            intervals.extend((mid, 0, H, "UNSTAFFED", "Excluded by reviewed mission") for mid in set(c.machine_ids))
        elif isinstance(c, AvoidPeak):
            clock0 = ds.info.horizon_start.hour + ds.info.horizon_start.minute / 60
            # Match every real interval, then round outwards to protect partial slots.
            for day in range(-1, math.ceil((clock0 + H) / 24) + 1):
                for period in ds.tariff:
                    if period.band != "PEAK":
                        continue
                    a = max(0, day * 24 + period.start_hour - clock0)
                    b = min(H, day * 24 + period.end_hour - clock0)
                    if a < b:
                        intervals.extend((mid, a, b, "UNSTAFFED", "Reviewed peak avoidance") for mid in machines)
    if not constraints:
        return ds
    ds.downtimes = []
    for mid in sorted(machines):
        rows = sorted((max(0, math.floor(a / step + 1e-9)), min(math.floor(H / step + 1e-9), math.ceil(b / step - 1e-9)),
                       kind, note) for m, a, b, kind, note in intervals if m == mid)
        merged = []
        for a, b, kind, note in rows:
            if b <= a:
                continue
            if merged and a <= merged[-1][1]:
                old = merged[-1]
                old[1] = max(old[1], b)
                if kind == "MAINTENANCE":
                    old[2] = kind
                if note and note not in old[3]:
                    old[3].append(note)
            else:
                merged.append([a, b, kind, [note] if note else []])
        ds.downtimes.extend(Downtime(machine_id=mid, start_hour=a * step, end_hour=b * step,
                                     kind=kind, description="; ".join(notes)) for a, b, kind, notes in merged)
    return ds
