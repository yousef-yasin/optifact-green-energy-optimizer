// API mode must show the connected plant's data. Every sentinel below differs from the bundled demo dataset on purpose:
// with identical values a view that still reads the demo constants would pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { api, type Mission, type Plan as ApiPlan } from "../../src/lib/api";
import { createApiService, toPlan, type ApiClient } from "../../src/app/data/api/apiService";
import { createMockService } from "../../src/app/data/mock/mockService";
import { MACHINES, PRODUCTS, SITE, TARIFF } from "../../src/app/data/mock/dataset";
import { memoryKV } from "../../src/app/data/storage";
import { eligibleMachines, nextTariffChange, priceText, scheduleRows, startClock, tariffAt } from "../../src/app/lib/plant";
import { dayLabel, hourLabel, hourRange, setHorizonStart } from "../../src/app/lib/format";
import { DEFAULT_SETTINGS, workspaceLabel } from "../../src/app/lib/settingsStore";
import { machineColor } from "../../src/app/lib/colors";
import { Gantt } from "../../src/app/components/Gantt";
import { Pipeline } from "../../src/app/components/Pipeline";

const info = {
  id: "sentinel", name: "SENTINEL Plant", sector: "s", location_label: "l", currency: "XYZ", is_synthetic: true, data_notice: "SENTINEL notice",
  horizon_start: "2027-03-04T00:00:00" /* a Thursday; the demo starts on a Monday */, horizon_hours: 72, slot_minutes: 15, transfer_lag_minutes: 0,
  grid_emission_factor_kg_per_kwh: null, emission_factor_source: null, tariff_notice: "SENTINEL tariff notice",
};
const dataset = {
  info,
  machines: [
    { id: "ZX-9", name: "SENTINEL press", stage: "FORMING", technology: "SENTINEL technology", commissioning_year: 2025, nominal_kw: 11, standby_kw: 1, changeover_kw: 2, initial_product_id: null },
    { id: "ZX-8", name: "SENTINEL packer", stage: "FINISHING", technology: "SENTINEL packing", commissioning_year: 2025, nominal_kw: 5, standby_kw: 1, changeover_kw: 0, initial_product_id: null },
  ],
  products: [{ id: "P-1", name: "SENTINEL product", mold_family: "SENT", color: "", unit_mass_g: 1, resin_id: "R", masterbatch_id: null, masterbatch_ratio: 0 }],
  routings: [{ product_id: "P-1", machine_id: "ZX-9", rate_units_per_hour: 1, run_kw: 1, scrap_rate: 0 }, { product_id: "P-1", machine_id: "ZX-8", rate_units_per_hour: 1, run_kw: 1, scrap_rate: 0 }],
  orders: [], downtimes: [], materials: [],
  tariff: [{ band: "PEAK", start_hour: 0, end_hour: 12, price_jod_per_kwh: 0.426 }, { band: "OFF_PEAK", start_hour: 12, end_hour: 24, price_jod_per_kwh: 0.204 }],
};
const client = (ds: unknown): ApiClient => ({ ...api, dataset: () => Promise.resolve(ds), agents: () => Promise.resolve([{ name: "SENTINEL agent", role: "r" }]) }) as unknown as ApiClient;
const reference = (ds: unknown = dataset) => createApiService({ client: client(ds) }).reference();

test("sentinel tariff: bands and prices come from the API, not the demo tariff", async () => {
  const ref = await reference();
  for (const hour of [3, 27, 51]) {
    assert.equal(tariffAt(ref.tariff, hour)!.band, "PEAK"); assert.equal(priceText(tariffAt(ref.tariff, hour)), "0.426");
    assert.notEqual(TARIFF.find((t) => hour % 24 >= t.start && hour % 24 < t.end)!.band, "PEAK", "the sentinel must differ from the demo tariff");
  }
  assert.deepEqual(nextTariffChange(ref.tariff, 27), { clock: 12, period: { band: "OFF_PEAK", start: 12, end: 24, price: 0.204 } });
  assert.equal(tariffAt(ref.tariff, 0, startClock("2027-03-04T13:00:00"))!.band, "OFF_PEAK"); // the tariff follows the clock, not the horizon hour
});

test("sentinel site, machines and products reach the views' lookups", async () => {
  const ref = await reference();
  assert.equal(ref.site.name, "SENTINEL Plant"); assert.equal(ref.site.notice, "SENTINEL notice"); assert.equal(ref.site.tariffNotice, "SENTINEL tariff notice"); assert.equal(ref.site.currency, "XYZ");
  assert.equal(ref.products[0].name, "SENTINEL product");
  const op = { productId: "P-1", stage: "FORMING" as const };
  assert.deepEqual(eligibleMachines(op, ref.routings, ref.machines).map((m) => [m.id, m.technology]), [["ZX-9", "SENTINEL technology"]]);
  assert.deepEqual(scheduleRows({ ops: [] }, ref.machines).map((r) => r.id), ["ZX-9", "ZX-8"]);
  assert.match(machineColor("ZX-9"), /^#/); assert.equal(machineColor("ZX-9"), machineColor("ZX-9"));
});

test("calendar follows the API's horizon start; without one no weekday is invented", async () => {
  try {
    await reference();
    assert.equal(hourLabel(0), "Thu 00:00"); assert.equal(hourLabel(30.5), "Fri 06:30"); assert.equal(hourRange(13, 17), "Thu \u206613:00–17:00\u2069");
    await reference({ ...dataset, info: { ...info, horizon_start: undefined } });
    assert.equal(hourLabel(30.5), "Day 2 06:30"); assert.equal(dayLabel(0), "Day 1");
  } finally { setHorizonStart(null); }
});

test("missing API fields stay missing: no demo value is substituted", async () => {
  const ref = await reference({ ...dataset, tariff: undefined, info: { ...info, name: undefined, data_notice: undefined } });
  assert.deepEqual(ref.tariff, []); assert.equal(tariffAt(ref.tariff, 18), null); assert.equal(nextTariffChange(ref.tariff, 18), null);
  assert.equal(priceText(null), null);
  const priceless = await reference({ ...dataset, tariff: [{ band: "PEAK", start_hour: 0, end_hour: 24 }] });
  assert.equal(priceText(tariffAt(priceless.tariff, 18)), null);
  assert.notEqual(ref.site.name, SITE.name); assert.ok(!ref.site.notice);
  assert.equal(workspaceLabel(DEFAULT_SETTINGS, "api", ref), "Plant name unavailable");
  const partial = [{ band: "PEAK" as const, start: 17, end: 21, price: 1 }];
  assert.equal(tariffAt(partial, 5), null, "an uncovered hour has no band");
});

test("workspace name: the connected plant's name replaces the demo default, a saved name always wins", async () => {
  const ref = await reference();
  assert.equal(workspaceLabel(DEFAULT_SETTINGS, "api", ref), "SENTINEL Plant");
  assert.equal(workspaceLabel(DEFAULT_SETTINGS, "api", undefined), "…");
  assert.equal(workspaceLabel(DEFAULT_SETTINGS, "api", null), "Plant name unavailable");
  assert.equal(workspaceLabel({ workspaceName: "Mine" }, "api", ref), "Mine");
  assert.equal(workspaceLabel(DEFAULT_SETTINGS, "mock", null), SITE.name);
});

test("an API failure rejects instead of returning demo data", async () => {
  const down = { ...api, dataset: () => Promise.reject(new Error("api down")), agents: () => Promise.reject(new Error("api down")), missions: () => Promise.reject(new Error("api down")), overview: () => Promise.reject(new Error("api down")), audit: () => Promise.reject(new Error("api down")) } as unknown as ApiClient;
  const s = createApiService({ client: down });
  for (const call of [s.reference, s.listPlans, s.activePlan, s.audit, s.reports]) await assert.rejects(call(), /api down/);
});

test("schedule: rows and peak shading come from the plan when the plant data has not loaded", () => {
  const trace = JSON.parse(fs.readFileSync(path.resolve("..", "artifacts", "agent_demo_trace.json"), "utf8")) as { mission: Mission; plan: ApiPlan };
  const { optimized } = toPlan({ plan: trace.plan, baseline: null, decisions: [], execution: null }, trace.mission, 15);
  const schedule = { ...optimized, ops: [{ ...optimized.ops[0], machineId: "ZX-9", start: 0, end: 5 }], changeovers: [], hourly: optimized.hourly.slice(0, 24).map((h) => ({ ...h, band: h.hour < 6 ? "PEAK" as const : "OFF_PEAK" as const })) };
  const html = renderToStaticMarkup(createElement(Gantt, { schedule }));
  assert.ok(html.includes("ZX-9")); for (const m of MACHINES) assert.ok(!html.includes(`>${m.id}<`), m.id);
  assert.match(html, /bg-amber\/\[\.07\]" style="left:0%;width:25%"/);
});

test("agent pipeline: no bundled agent list stands in for one that did not load", () => {
  const html = renderToStaticMarkup(createElement(Pipeline, { step: -1, unavailable: true }));
  assert.match(html, /agent list could not be loaded/); assert.doesNotMatch(html, /Intelligence/);
});

test("mock mode still serves its own plant", async () => {
  try {
    const ref = await createMockService({ kv: memoryKV() }).reference();
    assert.deepEqual([ref.site.name, ref.tariff, ref.machines.length, ref.products.length], [SITE.name, TARIFF, MACHINES.length, PRODUCTS.length]);
    assert.equal(hourLabel(0), "Mon 00:00");
  } finally { setHorizonStart(null); }
});

test("only the mock service and the source selector may import demo data", () => {
  const root = path.resolve("src"), bad: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name), rel = path.relative(root, p).replace(/\\/g, "/");
    if (e.isDirectory()) { if (rel !== "app/data/mock") walk(p); continue; }
    for (const m of fs.readFileSync(p, "utf8").matchAll(/from "([^"]*\/mock\/[^"]*)"/g)) bad.push(`${rel} ← ${m[1]}`);
  } };
  walk(root);
  assert.deepEqual(bad.sort(), ["app/data/service.ts ← ./mock/mockService", "app/lib/settings.tsx ← ../data/mock/config"]);
});
