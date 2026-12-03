"""Deterministic construction of the discrete-time planning problem.

The dataset (hours, kW, kg) is converted into a slot grid. Everything the solver,
the baseline heuristic, the evaluator and the validator need is precomputed here
so that all of them share the same, documented physics:

* duration_slots = ceil(qty / (rate * (1 - scrap)) * 60 / slot_minutes)
* process energy  = run_kw * duration_slots * slot_hours           [kWh]
* material input  = qty * unit_mass / (1 - scrap)                   [kg]
* scrap waste     = material input - qty * unit_mass                [kg]
* changeover energy = machine.changeover_kw * changeover_minutes/60 [kWh]
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .domain import FactoryDataset, Scenario


@dataclass
class OpOption:
    machine_id: str
    duration: int  # slots
    run_kw: float
    kwh: float
    scrap_kg: float
    material_kg: dict[str, float]  # consumption incl. scrap, per material
    rate_units_per_hour: float
    scrap_rate: float


@dataclass
class Operation:
    id: str
    order_id: str
    product_id: str
    stage: str  # FORMING | FINISHING
    quantity: int
    release: int  # earliest start slot
    due: int  # latest end slot (deadline, end of finishing)
    options: list[OpOption]
    predecessor: str | None = None  # op id that must finish first

    def option(self, machine_id: str) -> OpOption | None:
        return next((o for o in self.options if o.machine_id == machine_id), None)


@dataclass
class Problem:
    dataset: FactoryDataset
    scenario: Scenario
    slot_minutes: int
    horizon: int  # slots
    lag: int  # slots between forming end and finishing start
    price: list[float]  # JOD/kWh per slot
    band: list[str]  # tariff band per slot
    downtime: dict[str, list[tuple[int, int, str]]]  # machine -> [(start, end, kind)]
    operations: list[Operation]
    setup_slots: dict[tuple[str, str], int]
    setup_minutes: dict[tuple[str, str], int]
    purge_kg: dict[tuple[str, str], float]
    material_avail: dict[str, list[tuple[int, float]]]  # material -> [(slot, cumulative available)]
    machine_stage: dict[str, str]
    initial_product: dict[str, str | None]
    notes: list[str] = field(default_factory=list)

    @property
    def slot_hours(self) -> float:
        return self.slot_minutes / 60.0

    def op(self, op_id: str) -> Operation:
        return self._ops[op_id]

    def __post_init__(self) -> None:
        self._ops = {o.id: o for o in self.operations}

    def setup(self, a: str | None, b: str) -> int:
        if a is None or a == b:
            return 0
        return self.setup_slots.get((a, b), 0)

    def changeover_kwh(self, machine_id: str, a: str | None, b: str) -> float:
        if a is None or a == b:
            return 0.0
        m = self.dataset.machine(machine_id)
        return m.changeover_kw * self.setup(a, b) * self.slot_hours

    def changeover_purge(self, a: str | None, b: str) -> float:
        if a is None or a == b:
            return 0.0
        return self.purge_kg.get((a, b), 0.0)

    def slot_to_hours(self, s: int) -> float:
        return s * self.slot_hours


def _slot_floor(h: float, slot_minutes: int) -> int:
    return int(math.floor(h * 60 / slot_minutes + 1e-9))


def _slot_ceil(h: float, slot_minutes: int) -> int:
    return int(math.ceil(h * 60 / slot_minutes - 1e-9))


def build_problem(ds: FactoryDataset, scenario: Scenario | None = None) -> Problem:
    scenario = scenario or Scenario()
    sm = ds.info.slot_minutes
    H = _slot_floor(ds.info.horizon_hours, sm)
    slot_h = sm / 60.0
    lag = _slot_ceil(ds.info.transfer_lag_minutes / 60.0, sm)

    # Tariff per slot (daily repeating; clock offset from horizon start).
    start_clock = ds.info.horizon_start.hour + ds.info.horizon_start.minute / 60.0
    price: list[float] = []
    band: list[str] = []
    for s in range(H):
        clock = (start_clock + s * slot_h) % 24.0
        period = next((p for p in ds.tariff if p.start_hour <= clock + 1e-9 < p.end_hour), None)
        if period is None:
            raise ValueError(f"tariff does not cover clock hour {clock:.2f}")
        price.append(period.price_jod_per_kwh)
        band.append(period.band)

    downtime: dict[str, list[tuple[int, int, str]]] = {m.id: [] for m in ds.machines}
    for d in ds.downtimes:
        a = max(0, _slot_floor(d.start_hour, sm))
        b = min(H, _slot_ceil(d.end_hour, sm))
        if b > a:
            downtime[d.machine_id].append((a, b, d.kind))
    for k in downtime:
        downtime[k].sort()

    stage = {m.id: m.stage for m in ds.machines}
    routings: dict[str, list] = {}
    for r in ds.routings:
        routings.setdefault(r.product_id, []).append(r)

    ops: list[Operation] = []
    for o in ds.orders:
        prod = ds.product(o.product_id)
        qty = max(1, int(round(o.quantity_units * scenario.demand_multiplier)))
        release = max(0, _slot_ceil(o.release_hour, sm))
        due = min(H, _slot_floor(o.due_hour + scenario.deadline_shift_hours, sm))
        good_kg = qty * prod.unit_mass_g / 1000.0
        for st in ("FORMING", "FINISHING"):
            options: list[OpOption] = []
            for r in routings.get(o.product_id, []):
                if stage.get(r.machine_id) != st:
                    continue
                eff_rate = r.rate_units_per_hour * (1.0 - r.scrap_rate)
                dur = max(1, int(math.ceil(qty / eff_rate * 60.0 / sm - 1e-9)))
                if st == "FORMING":
                    input_kg = good_kg / (1.0 - r.scrap_rate)
                    scrap_kg = input_kg - good_kg
                    mats = {prod.resin_id: input_kg * (1.0 - prod.masterbatch_ratio)}
                    if prod.masterbatch_id and prod.masterbatch_ratio > 0:
                        mats[prod.masterbatch_id] = input_kg * prod.masterbatch_ratio
                else:
                    scrap_kg, mats = 0.0, {}
                options.append(OpOption(machine_id=r.machine_id, duration=dur, run_kw=r.run_kw,
                                        kwh=r.run_kw * dur * slot_h, scrap_kg=scrap_kg, material_kg=mats,
                                        rate_units_per_hour=r.rate_units_per_hour, scrap_rate=r.scrap_rate))
            options.sort(key=lambda x: x.machine_id)
            op_id = f"{o.id}/{'FORM' if st == 'FORMING' else 'FIN'}"
            ops.append(Operation(id=op_id, order_id=o.id, product_id=o.product_id, stage=st, quantity=qty,
                                 release=release, due=due, options=options,
                                 predecessor=f"{o.id}/FORM" if st == "FINISHING" else None))

    setup_slots: dict[tuple[str, str], int] = {}
    setup_minutes: dict[tuple[str, str], int] = {}
    purge: dict[tuple[str, str], float] = {}
    for c in ds.changeovers:
        key = (c.from_product_id, c.to_product_id)
        setup_minutes[key] = c.minutes
        setup_slots[key] = _slot_ceil(c.minutes / 60.0, sm)
        purge[key] = c.purge_kg

    material_avail: dict[str, list[tuple[int, float]]] = {}
    for m in ds.materials:
        events = sorted((max(0, _slot_ceil(d.arrival_hour, sm)), d.quantity_kg)
                        for d in ds.deliveries if d.material_id == m.id)
        cum = m.initial_stock_kg
        points: list[tuple[int, float]] = []
        for slot, q in events:
            if slot < H:
                points.append((slot, cum))  # available strictly before this slot
            cum += q
        points.append((H, cum))
        material_avail[m.id] = points

    return Problem(dataset=ds, scenario=scenario, slot_minutes=sm, horizon=H, lag=lag, price=price, band=band,
                   downtime=downtime, operations=ops, setup_slots=setup_slots, setup_minutes=setup_minutes,
                   purge_kg=purge, material_avail=material_avail, machine_stage=stage,
                   initial_product={m.id: m.initial_product_id for m in ds.machines})
