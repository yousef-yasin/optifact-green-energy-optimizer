"""External tools the agents call over the network. Nothing here returns a bundled, cached or invented value.

Both services are public, free and need no key:
  * Our World in Data  - lifecycle carbon intensity of a country's electricity (data: Ember, CC BY 4.0)
  * Open-Meteo         - hourly weather at the plant for the planning horizon (CC BY 4.0)

Only a country code or the plant's coordinates and dates are sent: never orders, customers or names.
A failed request raises ExternalToolError, which the tool trace records as ERROR; the mission then goes on without it.
"""
from __future__ import annotations

import csv
import hashlib
import io
import math
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from app.config import settings
from core.domain import FactoryInfo

CARBON_URL = "https://ourworldindata.org/grapher/carbon-intensity-electricity.csv"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
MAX_BYTES = 2_000_000
FORECAST_DAYS_AHEAD = 15  # the forecast endpoint covers today and the next 15 days
FORECAST_DAYS_BACK = 60  # older days come from the archive, which lags real time by a few days
HOT_C = 30.0
SUNNY_W_M2 = 200.0


class ExternalToolError(RuntimeError):
    """The service could not be reached or its answer was unusable. Safe to show to the user."""


def enabled() -> bool:
    return settings.external_tools.lower() != "off"


def _get(url: str, params: dict[str, Any]) -> httpx.Response:
    host = httpx.URL(url).host
    try:
        with httpx.Client(timeout=settings.external_tool_timeout_s) as client:
            r = client.get(url, params=params)
            for _ in range(3):
                # a service may move a file on its own site; never follow it to another host or to plain http
                if r.next_request is None or r.next_request.url.host != host or r.next_request.url.scheme != "https":
                    break
                r = client.send(r.next_request)
    except httpx.HTTPError as exc:
        raise ExternalToolError(f"{host} could not be reached ({type(exc).__name__})") from exc
    if r.status_code != 200:
        raise ExternalToolError(f"{host} answered HTTP {r.status_code}")
    if len(r.content) > MAX_BYTES:
        raise ExternalToolError(f"{host} sent an unexpectedly large answer")
    return r


def _evidence(r: httpx.Response) -> dict[str, Any]:
    """Enough to repeat the request and to show that this exact answer was received."""
    return {"request_url": str(r.request.url), "http_status": r.status_code, "bytes": len(r.content),
            "sha256": hashlib.sha256(r.content).hexdigest(),
            "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


# ------------------------------------------------------------------ 1. grid carbon intensity
def grid_carbon_intensity(country_code: str) -> dict[str, Any]:
    """Latest annual lifecycle carbon intensity of the country's electricity, in kg CO2e per kWh."""
    r = _get(CARBON_URL, {"csvType": "filtered", "country": country_code})
    rows = list(csv.reader(io.StringIO(r.text)))
    header = rows[0] if rows else []
    if header[:3] != ["Entity", "Code", "Year"] or len(header) < 4:
        raise ExternalToolError("Our World in Data changed its file format")
    original = next((i for i, h in enumerate(header) if "original year" in h.lower()), None)
    try:
        found = [(int(x[2]), x) for x in rows[1:] if len(x) >= 4 and x[1] == country_code and x[3]]
        if not found:
            raise ExternalToolError(f"Our World in Data has no carbon intensity for country {country_code}")
        year, row = max(found, key=lambda f: f[0])
        grams = float(row[3])
        if original is not None and len(row) > original and row[original]:
            year = int(row[original])  # the value is carried forward from this earlier year
    except ValueError as exc:
        raise ExternalToolError("Our World in Data sent a value that is not a number") from exc
    if not (math.isfinite(grams) and 0 < grams < 2000):
        raise ExternalToolError(f"Our World in Data sent an implausible carbon intensity ({grams} g/kWh)")
    return {"service": "Our World in Data (Ember)", "country": row[0], "country_code": country_code, "year": year,
            "factor_kg_per_kwh": round(grams / 1000, 5),
            "source": f"Ember via Our World in Data, {row[0]} {year}, lifecycle average of electricity generation",
            **_evidence(r)}


# ------------------------------------------------------------------ 2. weather at the plant
def site_weather(info: FactoryInfo, today: date | None = None) -> dict[str, Any]:
    """Hourly temperature and sunshine for exactly the planning horizon, in plant-local time."""
    today = today or datetime.now(timezone.utc).date()
    start = info.horizon_start.replace(tzinfo=None)
    end = start + timedelta(hours=info.horizon_hours)
    last_day = (end - timedelta(seconds=1)).date()
    if last_day > today + timedelta(days=FORECAST_DAYS_AHEAD):
        raise ExternalToolError(f"no weather forecast exists yet for {last_day} (limit: {FORECAST_DAYS_AHEAD} days ahead)")
    archive = last_day < today - timedelta(days=FORECAST_DAYS_BACK)
    r = _get(ARCHIVE_URL if archive else FORECAST_URL, {
        "latitude": info.latitude, "longitude": info.longitude, "hourly": "temperature_2m,shortwave_radiation",
        "start_date": start.date().isoformat(), "end_date": last_day.isoformat(), "timezone": "auto"})
    try:
        hourly = r.json()["hourly"]
        rows = [(datetime.fromisoformat(t), temp, sun) for t, temp, sun
                in zip(hourly["time"], hourly["temperature_2m"], hourly["shortwave_radiation"], strict=True)]
        first = start.replace(minute=0, second=0, microsecond=0)
        points = [{"hour": int((t - first).total_seconds() // 3600), "temperature_c": float(temp), "solar_w_m2": float(sun)}
                  for t, temp, sun in rows if first <= t < end and temp is not None and sun is not None]
    except (KeyError, TypeError, ValueError) as exc:
        raise ExternalToolError("Open-Meteo changed its answer format") from exc
    if not points:
        raise ExternalToolError("Open-Meteo has no weather data for the planning horizon")
    temps = [p["temperature_c"] for p in points]
    return {"service": "Open-Meteo", "kind": "historical reanalysis" if archive else "forecast",
            "source": "Open-Meteo.com", "hours_covered": len(points), "hours_in_horizon": info.horizon_hours,
            "min_temperature_c": min(temps), "max_temperature_c": max(temps),
            "hot_hours": [p["hour"] for p in points if p["temperature_c"] >= HOT_C],
            "sunny_hours": [p["hour"] for p in points if p["solar_w_m2"] >= SUNNY_W_M2],
            "thresholds": {"hot_c": HOT_C, "sunny_w_m2": SUNNY_W_M2}, **_evidence(r)}


def plan_against_weather(weather: dict[str, Any], kpis: dict[str, Any]) -> dict[str, Any]:
    """Relate a finished plan to the weather. Advisory: weather is not an input of the optimization."""
    sunny, hot = set(weather["sunny_hours"]), set(weather["hot_hours"])
    profile = kpis["hourly_profile"]
    total = kpis["total_kwh"]
    sun_kwh = sum(h["kwh"] for h in profile if h["hour"] in sunny)
    return {"kwh_in_sunny_hours": round(sun_kwh, 1), "pct_in_sunny_hours": round(sun_kwh / total * 100, 1) if total else 0.0,
            "kwh_in_hot_hours": round(sum(h["kwh"] for h in profile if h["hour"] in hot), 1),
            "hot_production_hours": sum(1 for h in profile if h["hour"] in hot and h["kwh"] > 0)}
