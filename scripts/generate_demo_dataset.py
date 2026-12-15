"""Generate the fully SYNTHETIC OPTIFACT demo factory dataset.

Deterministic (no randomness) so every run and every test sees identical data.
Nothing in this dataset is measured at, or provided by, a real factory.

Usage:  backend\\.venv\\Scripts\\python.exe scripts\\generate_demo_dataset.py
"""
from __future__ import annotations

import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from core.dataset_io import write_dataset  # noqa: E402
from core.domain import (  # noqa: E402
    Changeover, Downtime, FactoryDataset, FactoryInfo, Machine, Material,
    MaterialDelivery, Order, Product, Routing, TariffPeriod,
)

NOTICE = ("SYNTHETIC DEMO DATA. Fictional plant created for the OPTIFACT prototype. "
          "Not measured at, or supplied by, any real factory. Results are simulations.")


def build() -> FactoryDataset:
    info = FactoryInfo(
        id="demo-plastics-plant",
        name="Synthetic Demo Plant: Polymer Packaging Line",
        sector="Plastic packaging (injection & blow molding)",
        location_label="Fictional site (Jordan tariff context, JOD)",
        data_notice=NOTICE,
        horizon_start=datetime(2026, 1, 5, 0, 0),
        horizon_hours=72,
        slot_minutes=15,
        transfer_lag_minutes=30,
        grid_emission_factor_kg_per_kwh=None,
        emission_factor_source=None,
        country_code="JOR", latitude=31.95, longitude=35.93,  # Amman: gives the fictional site a grid and a climate
        tariff_notice=("Illustrative synthetic time-of-use tariff for demonstration. "
                       "Not an official NEPCO/EDCO/JEPCO/IDECO rate schedule."),
    )
    machines = [
        Machine(id="IM-01", name="Hydraulic Injection Molder 350t (legacy)", stage="FORMING",
                technology="Hydraulic", commissioning_year=2009, nominal_kw=80, standby_kw=9,
                changeover_kw=32, initial_product_id="CAP-28-WHT"),
        Machine(id="IM-02", name="Servo-Electric Injection Molder 350t", stage="FORMING",
                technology="All-electric servo", commissioning_year=2021, nominal_kw=52, standby_kw=3,
                changeover_kw=18, initial_product_id="CTN-500-NAT"),
        Machine(id="IM-03", name="Hybrid Injection Molder 250t", stage="FORMING",
                technology="Hybrid servo-hydraulic", commissioning_year=2016, nominal_kw=60, standby_kw=5,
                changeover_kw=24, initial_product_id="CAP-38-BLK"),
        Machine(id="BM-01", name="Extrusion Blow Molder", stage="FORMING",
                technology="Extrusion blow molding", commissioning_year=2014, nominal_kw=95, standby_kw=12,
                changeover_kw=40, initial_product_id="BTL-1L-NAT"),
        Machine(id="PK-01", name="Automated Print & Pack Line", stage="FINISHING",
                technology="Automated", commissioning_year=2019, nominal_kw=24, standby_kw=2, changeover_kw=0),
        Machine(id="PK-02", name="Semi-Automatic Pack Line", stage="FINISHING",
                technology="Semi-automatic", commissioning_year=2012, nominal_kw=14, standby_kw=1, changeover_kw=0),
    ]
    products = [
        Product(id="CAP-28-WHT", name="28 mm closure, white", mold_family="CAP28", color="WHT",
                unit_mass_g=2.6, resin_id="PP-H", masterbatch_id="MB-WHT", masterbatch_ratio=0.02),
        Product(id="CAP-28-BLU", name="28 mm closure, blue", mold_family="CAP28", color="BLU",
                unit_mass_g=2.6, resin_id="PP-H", masterbatch_id="MB-BLU", masterbatch_ratio=0.02),
        Product(id="CAP-38-BLK", name="38 mm closure, black", mold_family="CAP38", color="BLK",
                unit_mass_g=4.1, resin_id="PP-H", masterbatch_id="MB-BLK", masterbatch_ratio=0.02),
        Product(id="CTN-500-NAT", name="500 ml food container, natural", mold_family="CTN500", color="NAT",
                unit_mass_g=21.0, resin_id="PP-H"),
        Product(id="CTN-1000-WHT", name="1 L food container, white", mold_family="CTN1000", color="WHT",
                unit_mass_g=34.0, resin_id="PP-H", masterbatch_id="MB-WHT", masterbatch_ratio=0.02),
        Product(id="PAIL-5L-BLU", name="5 L industrial pail, blue", mold_family="PAIL5", color="BLU",
                unit_mass_g=190.0, resin_id="HDPE", masterbatch_id="MB-BLU", masterbatch_ratio=0.025),
        Product(id="BTL-1L-NAT", name="1 L bottle, natural", mold_family="BTL1L", color="NAT",
                unit_mass_g=42.0, resin_id="HDPE"),
        Product(id="BTL-1L-WHT", name="1 L bottle, white", mold_family="BTL1L", color="WHT",
                unit_mass_g=42.0, resin_id="HDPE", masterbatch_id="MB-WHT", masterbatch_ratio=0.02),
    ]
    R = Routing
    routings = [
        # forming: rate (units/h), run kW, scrap fraction
        R(product_id="CAP-28-WHT", machine_id="IM-01", rate_units_per_hour=9000, run_kw=68, scrap_rate=0.035),
        R(product_id="CAP-28-WHT", machine_id="IM-02", rate_units_per_hour=9600, run_kw=41, scrap_rate=0.016),
        R(product_id="CAP-28-WHT", machine_id="IM-03", rate_units_per_hour=7800, run_kw=50, scrap_rate=0.024),
        R(product_id="CAP-28-BLU", machine_id="IM-01", rate_units_per_hour=9000, run_kw=68, scrap_rate=0.035),
        R(product_id="CAP-28-BLU", machine_id="IM-02", rate_units_per_hour=9600, run_kw=41, scrap_rate=0.016),
        R(product_id="CAP-28-BLU", machine_id="IM-03", rate_units_per_hour=7800, run_kw=50, scrap_rate=0.024),
        R(product_id="CAP-38-BLK", machine_id="IM-01", rate_units_per_hour=6400, run_kw=70, scrap_rate=0.035),
        R(product_id="CAP-38-BLK", machine_id="IM-02", rate_units_per_hour=6800, run_kw=43, scrap_rate=0.016),
        R(product_id="CAP-38-BLK", machine_id="IM-03", rate_units_per_hour=5600, run_kw=52, scrap_rate=0.025),
        R(product_id="CTN-500-NAT", machine_id="IM-01", rate_units_per_hour=1500, run_kw=72, scrap_rate=0.030),
        R(product_id="CTN-500-NAT", machine_id="IM-02", rate_units_per_hour=1600, run_kw=45, scrap_rate=0.015),
        R(product_id="CTN-500-NAT", machine_id="IM-03", rate_units_per_hour=1300, run_kw=54, scrap_rate=0.022),
        R(product_id="CTN-1000-WHT", machine_id="IM-01", rate_units_per_hour=1000, run_kw=74, scrap_rate=0.032),
        R(product_id="CTN-1000-WHT", machine_id="IM-02", rate_units_per_hour=1050, run_kw=47, scrap_rate=0.017),
        R(product_id="PAIL-5L-BLU", machine_id="IM-01", rate_units_per_hour=280, run_kw=78, scrap_rate=0.038),
        R(product_id="PAIL-5L-BLU", machine_id="IM-03", rate_units_per_hour=240, run_kw=56, scrap_rate=0.026),
        R(product_id="BTL-1L-NAT", machine_id="BM-01", rate_units_per_hour=1100, run_kw=86, scrap_rate=0.028),
        R(product_id="BTL-1L-WHT", machine_id="BM-01", rate_units_per_hour=1100, run_kw=86, scrap_rate=0.028),
    ]
    finishing_rates = {  # PK-01 units/h ; PK-02 runs at ~55 % of that speed
        "CAP-28-WHT": 45000, "CAP-28-BLU": 45000, "CAP-38-BLK": 40000, "CTN-500-NAT": 6000,
        "CTN-1000-WHT": 5000, "PAIL-5L-BLU": 900, "BTL-1L-NAT": 4500, "BTL-1L-WHT": 4500,
    }
    for pid, rate in finishing_rates.items():
        routings.append(R(product_id=pid, machine_id="PK-01", rate_units_per_hour=rate, run_kw=20, scrap_rate=0.0))
        routings.append(R(product_id=pid, machine_id="PK-02", rate_units_per_hour=round(rate * 0.55),
                          run_kw=11, scrap_rate=0.0))

    O = Order
    orders = [
        O(id="SO-101", product_id="CAP-28-WHT", customer="Customer A (fictional)", quantity_units=110000, release_hour=0, due_hour=30, priority="HIGH"),
        O(id="SO-102", product_id="CAP-28-BLU", customer="Customer B (fictional)", quantity_units=90000, release_hour=0, due_hour=46),
        O(id="SO-103", product_id="CAP-38-BLK", customer="Customer A (fictional)", quantity_units=60000, release_hour=0, due_hour=40),
        O(id="SO-104", product_id="CTN-500-NAT", customer="Customer C (fictional)", quantity_units=14000, release_hour=0, due_hour=34, priority="HIGH"),
        O(id="SO-105", product_id="CTN-1000-WHT", customer="Customer C (fictional)", quantity_units=9000, release_hour=0, due_hour=54),
        O(id="SO-106", product_id="PAIL-5L-BLU", customer="Customer D (fictional)", quantity_units=2400, release_hour=0, due_hour=62),
        O(id="SO-107", product_id="BTL-1L-NAT", customer="Customer E (fictional)", quantity_units=18000, release_hour=0, due_hour=40),
        O(id="SO-108", product_id="BTL-1L-WHT", customer="Customer E (fictional)", quantity_units=16000, release_hour=0, due_hour=66),
        O(id="SO-109", product_id="CAP-28-WHT", customer="Customer B (fictional)", quantity_units=80000, release_hour=0, due_hour=66),
        O(id="SO-110", product_id="CTN-500-NAT", customer="Customer F (fictional)", quantity_units=10000, release_hour=12, due_hour=58),
        O(id="SO-111", product_id="CAP-38-BLK", customer="Customer F (fictional)", quantity_units=40000, release_hour=12, due_hour=70),
        O(id="SO-112", product_id="CAP-28-BLU", customer="Customer D (fictional)", quantity_units=60000, release_hour=24, due_hour=70),
        O(id="SO-113", product_id="CTN-1000-WHT", customer="Customer A (fictional)", quantity_units=6000, release_hour=24, due_hour=70),
        O(id="SO-114", product_id="PAIL-5L-BLU", customer="Customer G (fictional)", quantity_units=1600, release_hour=24, due_hour=70),
    ]
    materials = [
        Material(id="PP-H", name="Polypropylene homopolymer resin", kind="RESIN", initial_stock_kg=1600, cost_jod_per_kg=1.15),
        Material(id="HDPE", name="High-density polyethylene resin", kind="RESIN", initial_stock_kg=1100, cost_jod_per_kg=1.05),
        Material(id="MB-WHT", name="White masterbatch", kind="MASTERBATCH", initial_stock_kg=60, cost_jod_per_kg=3.40),
        Material(id="MB-BLU", name="Blue masterbatch", kind="MASTERBATCH", initial_stock_kg=40, cost_jod_per_kg=3.90),
        Material(id="MB-BLK", name="Black masterbatch", kind="MASTERBATCH", initial_stock_kg=30, cost_jod_per_kg=3.10),
    ]
    deliveries = [
        MaterialDelivery(material_id="PP-H", arrival_hour=26, quantity_kg=1400),
        MaterialDelivery(material_id="HDPE", arrival_hour=20, quantity_kg=1200),
    ]
    tariff = [
        TariffPeriod(band="OFF_PEAK", start_hour=0, end_hour=7, price_jod_per_kwh=0.068),
        TariffPeriod(band="SHOULDER", start_hour=7, end_hour=17, price_jod_per_kwh=0.098),
        TariffPeriod(band="PEAK", start_hour=17, end_hour=21, price_jod_per_kwh=0.142),
        TariffPeriod(band="SHOULDER", start_hour=21, end_hour=23, price_jod_per_kwh=0.098),
        TariffPeriod(band="OFF_PEAK", start_hour=23, end_hour=24, price_jod_per_kwh=0.068),
    ]
    downtimes = [
        Downtime(machine_id="BM-01", start_hour=13, end_hour=17, kind="MAINTENANCE", description="Parison head cleaning (planned)"),
        Downtime(machine_id="IM-02", start_hour=32, end_hour=38, kind="MAINTENANCE", description="Servo drive inspection & clamp lubrication (planned)"),
        Downtime(machine_id="IM-01", start_hour=56, end_hour=60, kind="MAINTENANCE", description="Hydraulic oil filter replacement (planned)"),
    ]
    for mid in ("PK-01", "PK-02"):
        downtimes.append(Downtime(machine_id=mid, start_hour=0, end_hour=6, kind="UNSTAFFED", description="Night shift not staffed"))
        for day in range(3):
            end = min(day * 24 + 30, 72)
            downtimes.append(Downtime(machine_id=mid, start_hour=day * 24 + 22, end_hour=end, kind="UNSTAFFED",
                                      description="Night shift not staffed"))

    lightness = {"NAT": 0, "WHT": 1, "BLU": 2, "BLK": 3}
    changeovers: list[Changeover] = []
    for a in products:
        for b in products:
            if a.id == b.id:
                continue
            darker_or_equal = lightness[b.color] >= lightness[a.color]
            colour_min, purge = (30, 6.0) if darker_or_equal else (75, 18.0)
            if a.color == b.color:
                colour_min, purge = 0, 2.0
            if a.mold_family == b.mold_family:
                minutes = colour_min
            else:
                minutes = 90 + colour_min // 2  # mold change + colour purge in parallel
                purge += 4.0
            changeovers.append(Changeover(from_product_id=a.id, to_product_id=b.id, minutes=minutes, purge_kg=purge))

    return FactoryDataset(info=info, machines=machines, products=products, routings=routings, orders=orders,
                          materials=materials, deliveries=deliveries, tariff=tariff, downtimes=downtimes,
                          changeovers=changeovers)


if __name__ == "__main__":
    out = ROOT / "datasets" / "demo_factory"
    write_dataset(build(), out)
    print(f"Synthetic demo dataset written to {out}")
