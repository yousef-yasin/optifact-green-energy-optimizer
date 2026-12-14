import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AR } from "../../src/app/i18n/ar";
import { isolateQuantities, setCurrentLang, translate, type Lang } from "../../src/app/i18n/core";
import { detailLabel, eventLabel, formatDetails } from "../../src/app/lib/audit";
import { changeOf } from "../../src/app/lib/planInsights";
import { hourRange, setHorizonStart, signedPct } from "../../src/app/lib/format";
import { ChangeTag } from "../../src/app/components/PlanViews";
import { Delta, Figure, Slider } from "../../src/app/components/ui";
import { MACHINES, PRODUCTS, SITE } from "../../src/app/data/mock/dataset";

const inLang = <T,>(l: Lang, f: () => T): T => { setCurrentLang(l); try { return f(); } finally { setCurrentLang("en"); } };
const LRI = "\u2066", PDI = "\u2069", FSI = "\u2068";

test("quantities and mixed names are isolated in Arabic, and English is untouched", () => {
  assert.equal(isolateQuantities("طاقة 1,496 kWh و 2.01 kWh/kg"), `طاقة ${LRI}1,496 kWh${PDI} و ${LRI}2.01 kWh/kg${PDI}`);
  assert.equal(isolateQuantities("−17.4% فقط"), `${LRI}−17.4%${PDI} فقط`);
  assert.equal(isolateQuantities("PLN-414 · IM-02 · SO-101/FORM"), "PLN-414 · IM-02 · SO-101/FORM"); // identifiers are not quantities
  for (const s of ["15%", "+15%", "−12%"]) assert.equal(isolateQuantities(`${LRI}${s}${PDI}`), `${LRI}${s}${PDI}`); // already isolated
  assert.equal(translate("ar", "{kwh} kWh moved out of peak", { kwh: "1,000" }), `نُقل ${LRI}1,000 kWh${PDI} خارج الذروة`);
  assert.equal(translate("en", "{kwh} kWh moved out of peak", { kwh: "1,000" }), "1,000 kWh moved out of peak");
  assert.ok(translate("ar", "{name} scenario, not released.", { name: "28 mm run (new)" }).includes(`${FSI}28 mm run (new)${PDI}`));
  assert.ok(translate("ar", "{id} approved.", { id: "PLN-414" }).endsWith("PLN-414."));
  assert.equal(translate("ar", "72 h"), "72 ساعة");
});

test("figure and unit keep their order; a translated unit follows the text", () => {
  const html = (unit: string) => renderToStaticMarkup(createElement(Figure, { unit, children: "135" }));
  assert.match(html("kW"), /dir="ltr"/); assert.doesNotMatch(html("ساعة"), /dir=/);
});

test("negative percentages: the sign stays in front in both languages", () => {
  for (const l of ["en", "ar"] as const) inLang(l, () => {
    assert.equal(signedPct(-15.9), `${LRI}−15.9%${PDI}`);
    assert.match(renderToStaticMarkup(createElement(Delta, { value: -15.9 })), /<bdi dir="ltr">−15\.9%<\/bdi>/);
  });
  assert.equal(renderToStaticMarkup(createElement(Delta, { value: NaN })), "", "no figure, no badge");
});

test("slider fill follows the thumb: rightwards in LTR, leftwards in RTL", () => {
  const html = () => renderToStaticMarkup(createElement(Slider, { label: "x", value: 0.25, onChange: () => {} }));
  assert.match(inLang("en", html), /linear-gradient\(to right, #c6f432 calc\(25%/);
  assert.match(inLang("ar", html), /linear-gradient\(to left, #c6f432 calc\(25%/);
});

test("trade-offs say whether a change is better or worse, whatever direction the number moved", () => {
  assert.equal(changeOf("down", 61, 70), "worsened"); assert.equal(changeOf("down", 70, 61), "improved");
  assert.equal(changeOf("up", 14, 12), "worsened"); assert.equal(changeOf("up", 12, 14), "improved"); assert.equal(changeOf("down", 5, 5), "same");
  const tag = (metric: string, baseline: number, optimized: number) => renderToStaticMarkup(createElement(ChangeTag, { metric, baseline, optimized }));
  assert.match(tag("makespanH", 61, 70), /data-change="worsened".*▲.*Worse/); assert.match(tag("makespanH", 70, 61), /data-change="improved".*▼.*Improved/);
  assert.match(tag("ordersOnTime", 14, 12), /data-change="worsened".*▼/); assert.equal(tag("makespanH", 61, 61), "");
  assert.match(inLang("ar", () => tag("makespanH", 61, 70)), /أسوأ/);
});

test("time ranges run start to end inside Arabic text, and chart axes are pinned left to right", () => {
  setHorizonStart("2026-01-05T00:00:00");
  try { assert.equal(inLang("ar", () => hourRange(13, 17)), `الاثنين ${LRI}13:00–17:00${PDI}`); } finally { setHorizonStart(null); }
  const src = (f: string) => fs.readFileSync(path.resolve("src/app", f), "utf8");
  assert.match(src("components/charts.tsx"), /dir="ltr" aria-label=\{baseline/);
  assert.match(src("pages/Overview.tsx"), /<div dir="ltr"[^>]*><span dir="auto">\{tr\("−12 h \(plan\)"\)/);
  assert.equal((src("pages/Analytics.tsx").match(/dir="ltr">\s*<ResponsiveContainer>/g) ?? []).length, 2);
});

test("audit details are readable text, complete, and never raw JSON", () => {
  const config = { config: { name: "Progress check", weights: { cost: 10, peak: 4 }, scenario: { demand_multiplier: 1, enforce_material_constraints: true }, time_limit_s: 30, workers: 4 } };
  assert.equal(formatDetails(config), "name: Progress check · weights: cost 10, peak 4 · scenario: demand multiplier 1, enforce material constraints true · time limit s: 30 · workers: 4");
  assert.equal(formatDetails({ reset: false }), "reset: false"); assert.equal(formatDetails({ format: "pdf", bytes: 46223 }), "format: pdf · bytes: 46223");
  assert.equal(formatDetails({ note: "Plan awaits" }), "Plan awaits"); assert.equal(formatDetails({ a: [1, { b: null }], c: {} }), "a: 1, (b —) · c: ");
  assert.equal(formatDetails({}), "—"); assert.equal(formatDetails(null), "—");
  const long = formatDetails({ a: { x: "y".repeat(300) } }); assert.ok(long.length > 300 && !/[{}"]/.test(long));
});

test("audit codes have labels in both languages", () => {
  const events = ["DATASET_LOADED", "MISSION_CREATED", "MISSION_STARTED", "MISSION_FINISHED", "MISSION_REVIEW_CONFIRMED", "PLAN_CREATED", "PLAN_MODIFIED", "PLAN_APPROVED", "PLAN_REJECTED", "PLAN_EXECUTED", "APPROVAL_REQUESTED", "DECISION_REFUSED", "EXECUTION_BLOCKED", "REPORT_GENERATED"];
  const statuses = ["AWAITING_APPROVAL", "PENDING_APPROVAL", "NO_SOLUTION", "INFEASIBLE", "FAILED", "REJECTED", "APPROVED", "EXECUTED", "BLOCKED"];
  assert.equal(eventLabel("APPROVAL_REQUESTED"), "Approval requested"); assert.equal(detailLabel("NO_SOLUTION"), "No solution"); assert.equal(detailLabel("not today"), "not today");
  inLang("ar", () => { for (const c of [...events, ...statuses]) assert.match(detailLabel(c), /^[\u0600-\u06ff\s]+$/, c); });
});

test("demo plant names, technologies and notices are translated (bundled and backend dataset)", () => {
  const csv = (f: string) => fs.readFileSync(path.resolve("..", "datasets", "demo_factory", `${f}.csv`), "utf8").trim().split(/\r?\n/).slice(1).map((l) => [...l.matchAll(/("([^"]*)"|[^,]*)(?:,|$)/g)].map((m) => m[2] ?? m[1]));
  const factory = JSON.parse(fs.readFileSync(path.resolve("..", "datasets", "demo_factory", "factory.json"), "utf8"));
  const names = [...MACHINES.flatMap((m) => [m.name, m.technology]), ...PRODUCTS.map((p) => p.name), SITE.name, ...csv("machines").flatMap((r) => [r[1], r[3]]), ...csv("products").map((r) => r[1]), factory.name, factory.data_notice, factory.tariff_notice];
  assert.ok(names.length === 44);
  assert.deepEqual([...new Set(names)].filter((n) => !(n in AR)), []);
});
