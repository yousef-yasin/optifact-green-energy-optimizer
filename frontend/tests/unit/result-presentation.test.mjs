import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Render the actual result component offline, without a temporary bundle or a browser.
const root = fileURLToPath(new URL("../../", import.meta.url));
const { outputFiles } = buildSync({
  absWorkingDir: root,
  entryPoints: ["src/app/components/ResultEvidence.tsx"],
  write: false,
  bundle: true,
  packages: "external",
  platform: "node",
  format: "cjs",
});
const component = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), component, component.exports);
const { SavedResultContent, SolverEvidence, readSavedEvidence } = component.exports;

test("renders FEASIBLE, pending approval, solver details, Arabic checks, and both supplied trade-offs", () => {
  // The viewer shows the backend KPI max_demand_kw (one-slot average) like every other page, not an hourly mean of its own.
  const kpis = (maxDemand, makespan) => ({
    max_demand_kw: maxDemand,
    hourly_profile: [{ kwh: 42 }, { kwh: 264 }],
    makespan_hours: makespan,
  });
  // Solver numbers are fixture values because the requested plan export is unavailable here.
  const input = {
    plan: {
      id: "PLN-9d6c37efbe", mission_id: "MSN-c4f3e8c551", status: "PENDING_APPROVAL",
      solver: { status: "FEASIBLE", objective_value: 12000, best_bound: 11000, gap_pct: 8.333, num_branches: 240 },
      kpis: kpis(277, 70), schedule: { operations: [{ end: 120 }, { end: 280 }] },
      validation: { summary: "12/12 checks passed", checks: Array.from({ length: 12 }, (_, index) => ({
        id: `C${index + 1}`, name: `Check ${index + 1}`, passed: true,
      })) },
      explanation: { text: "Original claim <5.\nSecond line." },
    },
    baseline: { kpis: kpis(268, 61) },
  };
  const evidence = readSavedEvidence(JSON.stringify(input));
  const html = renderToStaticMarkup(createElement(SavedResultContent, { evidence }));
  for (const expected of ["PENDING_APPROVAL", "12/12 checks passed", "Solver objective value", "12,000",
    "Best proven lower bound", "11,000", "Optimality gap", "8.333%", "Branches", "240",
    "did not prove that the solution is optimal", "Max 15-min demand", "268 → 277 kW (+9 kW)", "61 → 70 h (+9 h)",
    "Original backend text", "Original claim &lt;5.\nSecond line."]) assert.ok(html.includes(expected), expected);
  assert.equal((html.match(/lang="ar" dir="rtl"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /candidates evaluated|264 kW/i);
  assert.equal(evidence.plan.explanation.text, input.plan.explanation.text);
});

test("renders the repository's real saved trace without inventing a missing baseline", () => {
  const trace = readFileSync(new URL("../../../artifacts/agent_live_trace.json", import.meta.url), "utf8");
  const evidence = readSavedEvidence(trace);
  const html = renderToStaticMarkup(createElement(SavedResultContent, { evidence }));
  assert.ok(html.includes(evidence.plan.id));
  assert.match(html, /OPTIMAL/);
  assert.match(html, /12\/12 checks passed/);
  assert.match(html, /Trade-offs need a plan-detail export/);
  assert.doesNotMatch(html, /did not prove that the solution is optimal/);
});

test("preserves zero-valued solver statistics and shows unavailable fields explicitly", () => {
  const html = renderToStaticMarkup(createElement(SolverEvidence, { solver: {
    status: "OPTIMAL", objective_value: 0, best_bound: 0, gap_pct: 0, num_branches: null,
  } }));
  assert.match(html, /Optimality gap<\/dt><dd[^>]*>0%/);
  assert.equal((html.match(/>0<\/dd>/g) ?? []).length, 2);
  assert.match(html, /Branches<\/dt><dd[^>]*>Unavailable/);
});

test("rejects invalid JSON and incomplete result data", () => {
  assert.throws(() => readSavedEvidence("not JSON"), SyntaxError);
  assert.throws(() => readSavedEvidence('{"plan":{"id":"PLN-test"}}'), /Invalid result/);
});
