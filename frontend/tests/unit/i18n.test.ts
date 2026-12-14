import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { AR } from "../../src/app/i18n/ar";
import { LANG_KEY, applyDocument, dirOf, getLang, loadLang, saveLang, setCurrentLang, translate, tr } from "../../src/app/i18n/core";
import { memoryKV } from "../../src/app/data/storage";
import { BAND_LABEL, relTime } from "../../src/app/lib/format";
import { FAMILY_LABEL } from "../../src/app/lib/colors";
import { SOLVER_QUALITY_COPY } from "../../src/app/lib/planInsights";
import { PRESETS } from "../../src/app/data/presets";
import { FEASIBLE_NOTE, ORIGINAL_EXPLANATION_NOTE, increasedTradeoffs, solverMetrics } from "../../src/lib/resultPresentation";
import { AGENTS, DOWNTIMES, SITE } from "../../src/app/data/mock/dataset";

const SRC = path.resolve(process.cwd(), "src");

test("translate: Arabic lookup, English passthrough, fallback for unknown keys", () => {
  assert.equal(translate("en", "Approvals"), "Approvals");
  assert.equal(translate("ar", "Approvals"), "الموافقات");
  assert.equal(translate("ar", "some backend message"), "some backend message");
});

test("translate: placeholders interpolate and keep identifiers/numbers Latin", () => {
  assert.equal(translate("en", "{id} approved.", { id: "PLN-414" }), "PLN-414 approved.");
  assert.equal(translate("ar", "{id} approved.", { id: "PLN-414" }), "تمت الموافقة على PLN-414.");
  assert.equal(translate("ar", "{n}/{total} checks passed", { n: 7, total: 9 }), "نجح 7/9 من الفحوصات");
  // unknown placeholder names are left visible rather than silently dropped
  assert.equal(translate("en", "{a} and {b}", { a: 1 }), "1 and {b}");
});

test("language preference persists and rejects invalid stored values", () => {
  const kv = memoryKV();
  assert.equal(loadLang(kv), "en");
  assert.ok(saveLang(kv, "ar"));
  assert.equal(kv.getItem(LANG_KEY), "ar");
  assert.equal(loadLang(kv), "ar");
  kv.setItem(LANG_KEY, "fr");
  assert.equal(loadLang(kv, "en"), "en");
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
  assert.equal(loadLang(broken, "ar"), "ar");
  assert.equal(saveLang(broken, "en"), false);
});

test("applyDocument sets <html lang> and dir for RTL/LTR", () => {
  const doc = { documentElement: { lang: "", dir: "" } } as unknown as Document;
  applyDocument("ar", doc);
  assert.equal(doc.documentElement.lang, "ar"); assert.equal(doc.documentElement.dir, "rtl");
  applyDocument("en", doc);
  assert.equal(doc.documentElement.lang, "en"); assert.equal(doc.documentElement.dir, "ltr");
  assert.equal(dirOf("ar"), "rtl"); assert.equal(dirOf("en"), "ltr");
});

test("module-level tr() and format helpers follow the active language", () => {
  const prev = getLang();
  try {
    setCurrentLang("ar");
    assert.equal(tr("Settings"), "الإعدادات");
    assert.equal(BAND_LABEL.PEAK, "ذروة");
    assert.equal(relTime(new Date(Date.now() - 5 * 60_000).toISOString()), "قبل 5 دقيقة");
    setCurrentLang("en");
    assert.equal(BAND_LABEL.OFF_PEAK, "Off-peak");
    assert.equal(relTime(new Date(Date.now() - 2 * 3600_000).toISOString()), "2 h ago");
  } finally { setCurrentLang(prev); }
});

test("every Arabic entry keeps exactly the placeholders of its English key", () => {
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  const bad = Object.entries(AR).filter(([k, v]) => vars(k) !== vars(v)).map(([k]) => k);
  assert.deepEqual(bad, []);
  const empty = Object.entries(AR).filter(([, v]) => !v.trim()).map(([k]) => k);
  assert.deepEqual(empty, []);
});

/** Literal first arguments of tr()/t()/tt() calls across the UI sources. */
function sourceKeys(): Set<string> {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!["mock", "i18n"].includes(e.name)) walk(p); }
      else if (/\.tsx?$/.test(e.name)) files.push(p);
    }
  };
  walk(path.join(SRC, "app"));
  files.push(path.join(SRC, "main.tsx"));
  const keys = new Set<string>();
  for (const f of files) {
    const s = fs.readFileSync(f, "utf8");
    for (const m of s.matchAll(/(?<![\w.])(?:tr|t|tt)\(/g)) {
      let i = m.index! + m[0].length, depth = 1, q: string | null = null;
      const start = i;
      for (; i < s.length && depth; i++) {
        const c = s[i];
        if (q) { if (c === "\\") i++; else if (c === q) q = null; }
        else if (c === '"' || c === "'" || c === "`") q = c;
        else if ("([{".includes(c)) depth++;
        else if (")]}".includes(c)) depth--;
        else if (c === "," && depth === 1) break;
      }
      for (const lit of s.slice(start, i).matchAll(/"((?:[^"\\]|\\.)*)"/g)) keys.add(lit[1]);
    }
  }
  return keys;
}

// literals that appear inside tr(...) only as comparison operands (enum codes etc.), not as UI text
const NON_UI = /^(?:[A-Z_]+|api|baseline|done|fail|run|pending|blocked|\s*| — optimization report)$/;

test("every literal UI string passed to tr()/t() has an Arabic translation", () => {
  const keys = [...sourceKeys()].filter((k) => !NON_UI.test(k));
  assert.ok(keys.length > 300, `expected a full UI scan, got ${keys.length} keys`);
  const missing = keys.filter((k) => !(k in AR));
  assert.deepEqual(missing, []);
});

test("data-driven labels (nav, statuses, presets, agents, checks, notices) are translated", () => {
  const dynamic = [
    // NAV (Shell), STATUS + OP_STATE (ui.tsx), lifecycle (Pipeline.tsx)
    "Overview", "Optimization", "Assets", "Analytics", "Reports", "Approvals", "Settings", "Not found",
    "Awaiting approval", "Approved", "Released", "Rejected", "Superseded", "Invalid",
    "Running", "Changeover", "Maintenance", "Standby", "Unstaffed",
    "Generated", "Validated", "Human review", "Failed validation",
    // COMPARE_ROWS (PlanViews.tsx), W_LABEL (Optimization.tsx), weight labels (Settings.tsx)
    "Energy", "Electricity cost", "Peak-band energy", "Peak-band share", "Max demand", "Max {n}-min demand", "Material waste",
    "Changeovers", "Orders on time", "Energy intensity", "Makespan", "Energy (kWh)", "Peak demand", "Cost", "Waste", "Peak",
    // humanized audit events
    "Dataset loaded", "Plan created", "Plan approved", "Plan rejected", "Plan executed", "Plan modified", "Approval requested",
    "Mission created", "Mission finished", "Report generated",
    // backend /api/agents and validator check names
    "Data Quality Agent", "Factory Intelligence Agent", "Production Planning Agent", "Energy Intelligence Agent", "Optimization Agent",
    "Independent Validation Agent", "Decision Explanation Agent", "Human Approval Controller",
    "Every operation scheduled exactly once", "No overlapping jobs / changeovers on any machine", "Material inventory and delivery timing",
    "No plans yet — run an optimization to create the first plan.",
    ...Object.values(FAMILY_LABEL), ...Object.values(SOLVER_QUALITY_COPY).flatMap((c) => [c.title, c.body]),
    // saved-result viewer: labels and notes translated at render time
    ...solverMetrics().flatMap((m) => [m.label, m.value]),
    ...[null, 15].flatMap((slot) => increasedTradeoffs({ demandKw: 0, makespanHours: 0 }, { demandKw: 1, makespanHours: 1 }, slot)).map((r) => r.label),
    FEASIBLE_NOTE, ORIGINAL_EXPLANATION_NOTE,
    "Choose a valid OPTIFACT plan-detail JSON export or agent trace with a plan.",
    ...PRESETS.map((p) => p.name), "Custom scenario",
    ...AGENTS.flatMap((a) => [a.name, a.role]),
    ...DOWNTIMES.map((d) => d.description),
    SITE.notice, SITE.tariffNotice,
  ];
  const missing = dynamic.filter((k) => !(k in AR));
  assert.deepEqual(missing, []);
});

test("no physical left/right Tailwind utilities remain outside LTR-pinned timeline code", () => {
  const offenders: string[] = [];
  const dir = path.join(SRC, "app");
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".tsx") && e.name !== "Gantt.tsx") {
        const s = fs.readFileSync(p, "utf8");
        for (const m of s.matchAll(/(?<=[\s"'`:])(?:-?(?:ml|mr|pl|pr)-[\d[]|-?(?:left|right)-[\d[]|text-(?:left|right)\b|border-[lr]\b|rounded-[lr]\b)/g))
          offenders.push(`${e.name}: ${m[0]}`);
      }
    }
  };
  walk(dir);
  assert.deepEqual(offenders, []);
});
