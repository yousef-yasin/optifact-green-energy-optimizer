import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryKV } from "../../src/app/data/storage";
import { DEFAULT_SETTINGS, LEGACY_SETTINGS_KEY, SETTINGS_KEY, SETTINGS_VERSION, loadSettings, sanitizeSettings, saveSettings } from "../../src/app/lib/settingsStore";

test("defaults when nothing is stored", () => {
  const r = loadSettings(memoryKV());
  assert.equal(r.status, "empty"); assert.deepEqual(r.settings, DEFAULT_SETTINGS);
});

test("save then load restores the same settings", () => {
  const kv = memoryKV();
  saveSettings(kv, { ...DEFAULT_SETTINGS, workspaceName: "Line 2", demoFailRequests: true });
  const r = loadSettings(kv);
  assert.equal(r.status, "restored"); assert.equal(r.settings.workspaceName, "Line 2"); assert.equal(r.settings.demoFailRequests, true);
});

test("migrates the legacy pre-envelope key and keeps the legacy value untouched", () => {
  const kv = memoryKV();
  const legacy = JSON.stringify({ ...DEFAULT_SETTINGS, reviewer: "A. Old", units: "kWh", timezone: "UTC" });
  kv.setItem(LEGACY_SETTINGS_KEY, legacy);
  const r = loadSettings(kv);
  assert.equal(r.status, "migrated-legacy"); assert.equal(r.settings.reviewer, "A. Old");
  assert.ok(!("units" in r.settings) && !("timezone" in r.settings));
  assert.equal(JSON.parse(kv.getItem(SETTINGS_KEY)!).v, SETTINGS_VERSION);
  assert.equal(kv.getItem(LEGACY_SETTINGS_KEY), legacy);
  assert.equal(loadSettings(kv).status, "restored"); // migration runs once
});

test("migrates a v1 envelope (drops removed fields)", () => {
  const kv = memoryKV();
  kv.setItem(SETTINGS_KEY, JSON.stringify({ v: 1, savedAt: "2026-01-01T00:00:00Z", data: { ...DEFAULT_SETTINGS, workers: 4, units: "MWh" } }));
  const r = loadSettings(kv);
  assert.equal(r.status, "migrated"); assert.equal(r.settings.workers, 4); assert.ok(!("units" in r.settings));
});

test("corrupted or future settings fall back to defaults", () => {
  const kv = memoryKV();
  kv.setItem(SETTINGS_KEY, "garbage");
  assert.deepEqual(loadSettings(kv), { settings: DEFAULT_SETTINGS, status: "reset-corrupt", detail: "Stored data was not valid JSON" });
  kv.setItem(SETTINGS_KEY, JSON.stringify({ v: 99, savedAt: "x", data: {} }));
  assert.equal(loadSettings(kv).status, "reset-version");
});

test("sanitize repairs bad fields individually and clamps ranges", () => {
  const s = sanitizeSettings({ workspaceName: "", reviewer: 5, workers: 999, timeLimitS: -1, demoLatencyMs: "fast", defaultWeights: { cost: 2, energy: "x" }, compact: true });
  assert.equal(s.workspaceName, DEFAULT_SETTINGS.workspaceName);
  assert.equal(s.reviewer, "");
  assert.equal(s.workers, 16); assert.equal(s.timeLimitS, 5);
  assert.equal(s.demoLatencyMs, DEFAULT_SETTINGS.demoLatencyMs);
  assert.equal(s.defaultWeights.cost, 1); assert.equal(s.defaultWeights.energy, DEFAULT_SETTINGS.defaultWeights.energy);
  assert.equal(s.compact, true);
});

test("no reviewer identity is shipped, and the old demo default is cleared once without touching other settings", () => {
  assert.equal(DEFAULT_SETTINGS.reviewer, "");
  const stored = (v: number, data: object) => { const kv = memoryKV(); kv.setItem(SETTINGS_KEY, JSON.stringify({ v, savedAt: "2026-12-01T00:00:00Z", data })); return kv; };
  const old = loadSettings(stored(2, { ...DEFAULT_SETTINGS, reviewer: "R. Khalil", workspaceName: "My plant", timeLimitS: 45 })).settings;
  assert.deepEqual([old.reviewer, old.workspaceName, old.timeLimitS], ["", "My plant", 45]);
  assert.equal(loadSettings(stored(2, { ...DEFAULT_SETTINGS, reviewer: "Lina H." })).settings.reviewer, "Lina H.");
  const kv = memoryKV(); kv.setItem(LEGACY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, reviewer: "R. Khalil" }));
  assert.equal(loadSettings(kv).settings.reviewer, "");
  // a name entered from now on is the user's own choice and stays
  const chosen = memoryKV(); saveSettings(chosen, { ...DEFAULT_SETTINGS, reviewer: "R. Khalil" });
  assert.equal(loadSettings(chosen).settings.reviewer, "R. Khalil");
});
