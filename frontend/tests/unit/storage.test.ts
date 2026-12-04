import { test } from "node:test";
import assert from "node:assert/strict";
import { loadVersioned, memoryKV, saveVersioned, type KV } from "../../src/app/data/storage";

const isNumBox = (d: unknown): d is { n: number } => !!d && typeof (d as { n: unknown }).n === "number";

test("empty storage reports 'empty'", () => {
  assert.equal(loadVersioned(memoryKV(), "k", 1, isNumBox).status, "empty");
});

test("round-trips data inside a versioned envelope", () => {
  const kv = memoryKV();
  assert.deepEqual(saveVersioned(kv, "k", 3, { n: 7 }), { ok: true });
  const env = JSON.parse(kv.getItem("k")!);
  assert.equal(env.v, 3);
  assert.ok(Date.parse(env.savedAt));
  const r = loadVersioned(kv, "k", 3, isNumBox);
  assert.equal(r.status, "restored");
  assert.deepEqual(r.data, { n: 7 });
});

test("corrupted JSON is discarded, not thrown", () => {
  const kv = memoryKV(); kv.setItem("k", "{not json");
  const r = loadVersioned(kv, "k", 1, isNumBox);
  assert.equal(r.status, "reset-corrupt"); assert.equal(r.data, null);
});

test("missing envelope / wrong shape / failed validation are reset", () => {
  const kv = memoryKV();
  for (const raw of ["[1,2]", '"str"', "null", '{"n":1}', '{"v":"1","data":{}}', '{"v":1,"data":{"n":"x"}}']) {
    kv.setItem("k", raw);
    assert.equal(loadVersioned(kv, "k", 1, isNumBox).status, "reset-corrupt", raw);
  }
});

test("migrates forward step by step", () => {
  const kv = memoryKV();
  kv.setItem("k", JSON.stringify({ v: 1, savedAt: "x", data: { count: 2 } }));
  const r = loadVersioned(kv, "k", 3, isNumBox, {
    1: (d) => ({ value: (d as { count: number }).count }),
    2: (d) => ({ n: (d as { value: number }).value * 10 }),
  });
  assert.equal(r.status, "migrated"); assert.equal(r.fromVersion, 1); assert.deepEqual(r.data, { n: 20 });
});

test("a missing migration step or a newer stored version resets", () => {
  const kv = memoryKV();
  kv.setItem("k", JSON.stringify({ v: 1, savedAt: "x", data: { n: 1 } }));
  assert.equal(loadVersioned(kv, "k", 3, isNumBox, { 2: (d) => d }).status, "reset-version");
  kv.setItem("k", JSON.stringify({ v: 9, savedAt: "x", data: { n: 1 } }));
  assert.equal(loadVersioned(kv, "k", 3, isNumBox).status, "reset-version");
});

test("a throwing migration is reported as corrupt", () => {
  const kv = memoryKV();
  kv.setItem("k", JSON.stringify({ v: 1, savedAt: "x", data: {} }));
  const r = loadVersioned(kv, "k", 2, isNumBox, { 1: () => { throw new Error("boom"); } });
  assert.equal(r.status, "reset-corrupt"); assert.match(r.detail!, /boom/);
});

test("storage failures never throw: unavailable reads and quota writes", () => {
  const broken: KV = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }, removeItem: () => {} };
  assert.equal(loadVersioned(broken, "k", 1, isNumBox).status, "unavailable");
  const w = saveVersioned(broken, "k", 1, { n: 1 });
  assert.equal(w.ok, false);
  assert.equal(!w.ok && w.quota, true);
});
