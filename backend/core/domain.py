"""Factory domain model (Pydantic v2).

Every quantity carries its unit in the field name. All demo data is synthetic.
Times are expressed in hours relative to the planning horizon start.
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

Stage = Literal["FORMING", "FINISHING"]
DowntimeKind = Literal["MAINTENANCE", "UNSTAFFED"]
TariffBand = Literal["PEAK", "SHOULDER", "OFF_PEAK"]


class FactoryInfo(BaseModel):
    id: str
    name: str
    sector: str
    location_label: str
    currency: str = "JOD"
    is_synthetic: bool = True
    data_notice: str
    horizon_start: datetime
    horizon_hours: int = Field(gt=0, le=24 * 14)
    slot_minutes: int = Field(default=15, gt=0, le=60)
    transfer_lag_minutes: int = Field(default=30, ge=0)
    # CO2e is computed ONLY if both a factor and a documented source are provided.
    grid_emission_factor_kg_per_kwh: Optional[float] = Field(default=None, ge=0)
    emission_factor_source: Optional[str] = None
    tariff_notice: str = ""
    # Used only by the external tools. Without them the tools are not called and the mission runs as before.
    country_code: Optional[str] = Field(default=None, pattern=r"^[A-Z]{3}$")  # ISO 3166-1 alpha-3, e.g. JOR
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @property
    def co2e_enabled(self) -> bool:
        return bool(self.grid_emission_factor_kg_per_kwh is not None and self.emission_factor_source)


class Machine(BaseModel):
    id: str
    name: str
    stage: Stage
    technology: str
    commissioning_year: int
    nominal_kw: float = Field(gt=0)
    standby_kw: float = Field(ge=0)
    changeover_kw: float = Field(ge=0)
    initial_product_id: Optional[str] = None


class Product(BaseModel):
    id: str
    name: str
    mold_family: str
    color: str
    unit_mass_g: float = Field(gt=0)
    resin_id: str
    masterbatch_id: Optional[str] = None
    masterbatch_ratio: float = Field(default=0.0, ge=0, lt=0.2)


class Routing(BaseModel):
    product_id: str
    machine_id: str
    rate_units_per_hour: float = Field(gt=0)
    run_kw: float = Field(gt=0)
    scrap_rate: float = Field(ge=0, lt=0.5)


class Order(BaseModel):
    id: str
    product_id: str
    customer: str
    quantity_units: int = Field(gt=0)
    release_hour: float = Field(ge=0)
    due_hour: float = Field(gt=0)
    priority: Literal["NORMAL", "HIGH"] = "NORMAL"

    @model_validator(mode="after")
    def _window(self) -> "Order":
        if self.due_hour <= self.release_hour:
            raise ValueError(f"order {self.id}: due_hour must be after release_hour")
        return self


class Material(BaseModel):
    id: str
    name: str
    kind: Literal["RESIN", "MASTERBATCH"]
    initial_stock_kg: float = Field(ge=0)
    cost_jod_per_kg: float = Field(gt=0)


class MaterialDelivery(BaseModel):
    material_id: str
    arrival_hour: float = Field(ge=0)
    quantity_kg: float = Field(gt=0)


class TariffPeriod(BaseModel):
    band: TariffBand
    start_hour: float = Field(ge=0, le=24)
    end_hour: float = Field(ge=0, le=24)
    price_jod_per_kwh: float = Field(gt=0)

    @field_validator("end_hour")
    @classmethod
    def _end(cls, v: float, info):  # noqa: ANN001
        start = info.data.get("start_hour")
        if start is not None and v <= start:
            raise ValueError("tariff end_hour must be greater than start_hour (split wrap-around periods)")
        return v


class Downtime(BaseModel):
    machine_id: str
    start_hour: float = Field(ge=0)
    end_hour: float = Field(gt=0)
    kind: DowntimeKind
    description: str = ""


class Changeover(BaseModel):
    from_product_id: str
    to_product_id: str
    minutes: int = Field(ge=0)
    purge_kg: float = Field(ge=0)


class FactoryDataset(BaseModel):
    info: FactoryInfo
    machines: list[Machine]
    products: list[Product]
    routings: list[Routing]
    orders: list[Order]
    materials: list[Material]
    deliveries: list[MaterialDelivery] = []
    tariff: list[TariffPeriod]
    downtimes: list[Downtime] = []
    changeovers: list[Changeover] = []

    def machine(self, mid: str) -> Machine:
        return next(m for m in self.machines if m.id == mid)

    def product(self, pid: str) -> Product:
        return next(p for p in self.products if p.id == pid)

    def material(self, mid: str) -> Material:
        return next(m for m in self.materials if m.id == mid)


class Weights(BaseModel):
    """Integer priority weights (0-10) for the scalarised objective."""
    cost: int = Field(default=5, ge=0, le=10)
    energy: int = Field(default=5, ge=0, le=10)
    waste: int = Field(default=5, ge=0, le=10)
    peak: int = Field(default=3, ge=0, le=10)

    @model_validator(mode="after")
    def _nonzero(self) -> "Weights":
        if self.cost + self.energy + self.waste + self.peak == 0:
            raise ValueError("at least one objective weight must be positive")
        return self


class Scenario(BaseModel):
    demand_multiplier: float = Field(default=1.0, gt=0, le=3)
    deadline_shift_hours: float = Field(default=0.0, ge=-48, le=48)
    enforce_material_constraints: bool = True


class MissionConfig(BaseModel):
    name: str = "Green optimization mission"
    weights: Weights = Weights()
    scenario: Scenario = Scenario()
    time_limit_s: float = Field(default=30.0, ge=1, le=600)
    workers: int = Field(default=8, ge=1, le=32)
