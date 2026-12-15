"""External tools against recorded answers. The real services are exercised by scripts/verify_e2e.py --external."""
from datetime import date, datetime

import httpx
import pytest

from agents import external_tools as x
from agents import llm
from agents.base import AgentStatus, MissionState
from agents.energy_intelligence import EnergyIntelligenceAgent
from agents.factory_intelligence import FactoryIntelligenceAgent
from core.domain import MissionConfig

CSV = "Entity,Code,Year,Carbon intensity,Carbon intensity (Original Year)\nJordan,JOR,2023,500.0,\nJordan,JOR,2025,529.79,2024\nWorld,,2025,470,\n"


@pytest.fixture()
def web(monkeypatch):
    """Route every request of the tools to `web.handler`; nothing reaches the network."""
    class Web:
        handler = staticmethod(lambda request: httpx.Response(200, text=CSV))
        requests: list = []
    w = Web()
    w.requests = []

    def handle(request):  # noqa: ANN001, ANN202
        w.requests.append(request)
        return w.handler(request)
    real = httpx.Client
    monkeypatch.setattr(x.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handle), **kw))
    monkeypatch.setattr(x.settings, "external_tools", "auto")
    return w


def weather_json(start="2026-01-05", days=3):  # noqa: ANN001, ANN201
    base = datetime.fromisoformat(start)
    times = [base.replace(hour=h).isoformat(timespec="minutes").replace(f"-{base.day:02d}T", f"-{base.day + d:02d}T") for d in range(days) for h in range(24)]
    return {"hourly": {"time": times, "temperature_2m": [20 + (i % 24) / 2 for i in range(len(times))],
                       "shortwave_radiation": [500 if 8 <= i % 24 < 16 else 0 for i in range(len(times))]}}


def test_carbon_factor_uses_the_latest_row_and_its_true_year(web):
    r = x.grid_carbon_intensity("JOR")
    assert (r["factor_kg_per_kwh"], r["year"], r["country"], r["http_status"]) == (0.52979, 2024, "Jordan", 200)
    assert len(r["sha256"]) == 64 and "Ember" in r["source"]


def test_redirects_are_followed_only_on_the_same_site(web):
    web.handler = lambda q: httpx.Response(200, text=CSV) if q.url.path == "/new" else httpx.Response(301, headers={"location": "/new"})
    assert x.grid_carbon_intensity("JOR")["request_url"].endswith("/new")
    web.handler = lambda q: httpx.Response(302, headers={"location": "https://elsewhere.example/x"})
    with pytest.raises(x.ExternalToolError, match="HTTP 302"):
        x.grid_carbon_intensity("JOR")
    assert {q.url.host for q in web.requests} == {"ourworldindata.org"}


@pytest.mark.parametrize("answer", [httpx.Response(503), httpx.Response(200, text="<html>"), httpx.Response(200, text=""),
                                    httpx.Response(200, text=CSV.replace("529.79", "oops")), httpx.Response(200, text=CSV.replace("529.79", "-4"))])
def test_unusable_carbon_answers_raise_and_never_invent_a_value(web, answer):
    web.handler = lambda q: answer
    with pytest.raises(x.ExternalToolError):
        x.grid_carbon_intensity("JOR")


def test_weather_covers_the_horizon_and_picks_archive_or_forecast(web, demo_ds):
    web.handler = lambda q: httpx.Response(200, json=weather_json())
    w = x.site_weather(demo_ds.info, today=date(2026, 12, 15))
    assert w["kind"] == "historical reanalysis" and w["hours_covered"] == 72
    assert w["sunny_hours"][:8] == list(range(8, 16)) and w["hot_hours"][:4] == [20, 21, 22, 23]
    assert x.site_weather(demo_ds.info, today=date(2026, 1, 4))["kind"] == "forecast"
    assert [q.url.host for q in web.requests] == ["archive-api.open-meteo.com", "api.open-meteo.com"]
    n = len(web.requests)
    with pytest.raises(x.ExternalToolError, match="no weather forecast exists"):
        x.site_weather(demo_ds.info, today=date(2025, 1, 1))
    assert len(web.requests) == n


@pytest.mark.parametrize("answer", [
    httpx.Response(500), httpx.Response(200, text="<html>"), httpx.Response(200, json={}),
    httpx.Response(200, json={"hourly": {"time": ["2026-01-05T00:00"], "temperature_2m": [], "shortwave_radiation": []}}),
    httpx.Response(200, json={"hourly": {"time": ["2026-01-05T00:00"], "temperature_2m": ["hot"], "shortwave_radiation": [1]}}),
    httpx.Response(200, json={"hourly": {"time": ["2026-01-05T00:00"], "temperature_2m": [None], "shortwave_radiation": [None]}}),
])
def test_unusable_weather_answers_raise_and_never_invent_a_value(web, demo_ds, answer):
    web.handler = lambda q: answer
    with pytest.raises(x.ExternalToolError):
        x.site_weather(demo_ds.info, today=date(2026, 1, 4))


def test_only_place_and_dates_leave_the_computer(web, demo_ds):
    web.handler = lambda q: httpx.Response(200, json=weather_json())
    x.site_weather(demo_ds.info, today=date(2026, 12, 15))
    assert set(web.requests[0].url.params) == {"latitude", "longitude", "hourly", "start_date", "end_date", "timezone"}


def test_plan_against_weather():
    weather = {"sunny_hours": [1], "hot_hours": [1, 2]}
    kpis = {"total_kwh": 40.0, "hourly_profile": [{"hour": 0, "kwh": 30.0}, {"hour": 1, "kwh": 10.0}, {"hour": 2, "kwh": 0.0}]}
    assert x.plan_against_weather(weather, kpis) == {"kwh_in_sunny_hours": 10.0, "pct_in_sunny_hours": 25.0, "kwh_in_hot_hours": 10.0, "hot_production_hours": 1}


@pytest.fixture()
def run(monkeypatch, demo_ds):
    """Run one agent without a database, collecting its tool names."""
    def go(cls, ds=None):  # noqa: ANN001, ANN202
        agent, state, names = cls("MSN-x", 1), MissionState("MSN-x", (ds or demo_ds).model_copy(deep=True), MissionConfig()), []
        monkeypatch.setattr(agent, "tool", lambda name, args, fn, summarise=None, **kw: (names.append(name), fn())[1])
        return agent.run(state), state, names
    return go


def test_energy_agent_enables_co2e_with_the_fetched_factor(web, run):
    out, state, names = run(EnergyIntelligenceAgent)
    assert out.status == AgentStatus.COMPLETED and "fetch_grid_carbon_intensity" in names
    assert state.dataset.info.co2e_enabled and state.dataset.info.grid_emission_factor_kg_per_kwh == 0.52979


def test_agents_continue_with_a_warning_when_the_services_are_down(web, run):
    def down(q):  # noqa: ANN001, ANN202
        raise httpx.ConnectError("offline", request=q)
    web.handler = down
    out, state, _ = run(EnergyIntelligenceAgent)
    assert out.status == AgentStatus.WARNING and not state.dataset.info.co2e_enabled and "could not be fetched" in out.summary
    out, state, _ = run(FactoryIntelligenceAgent)
    assert out.status == AgentStatus.WARNING and "weather" not in state.facts and "not available" in out.summary


def test_tools_are_not_called_when_off_or_without_a_place(web, run, demo_ds, monkeypatch):
    ds = demo_ds.model_copy(deep=True)
    ds.info.country_code = ds.info.latitude = None
    run(EnergyIntelligenceAgent, ds), run(FactoryIntelligenceAgent, ds)
    monkeypatch.setattr(x.settings, "external_tools", "off")
    run(EnergyIntelligenceAgent), run(FactoryIntelligenceAgent)
    assert web.requests == []


def test_llm_is_skipped_when_memory_is_short(monkeypatch):
    monkeypatch.setattr(llm, "llm_status", lambda: {"available": True, "detail": "ready"})
    monkeypatch.setattr(llm, "_model_loaded", lambda: False)
    monkeypatch.setattr(llm, "free_ram_gb", lambda: 1.1)
    monkeypatch.setattr(llm.httpx, "post", lambda *a, **k: pytest.fail("the model must not be loaded"))
    r = llm.phrase_with_llm({}, "Plan is valid.")
    assert (r["source"], r["text"]) == ("deterministic", "Plan is valid.") and "1.1 GB" in r["detail"]


def test_free_memory_is_measured():
    assert 0 < llm.free_ram_gb() < 4096
