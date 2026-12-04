/**
 * Versioned, fault-tolerant browser persistence.
 *
 * Every value is wrapped in an envelope `{ v, savedAt, data }`. On load the
 * envelope is parsed, migrated forward step by step, then validated. Anything
 * unreadable (bad JSON, failed validation, a version from the future, a missing
 * migration) is discarded and reported — callers fall back to defaults and can
 * tell the user what happened. Storage failures (private mode, quota) never throw.
 */
export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export type LoadStatus = "empty" | "restored" | "migrated" | "reset-corrupt" | "reset-version" | "unavailable";
export interface LoadResult<T> { status: LoadStatus; data: T | null; fromVersion?: number; savedAt?: string; detail?: string }
export interface Envelope { v: number; savedAt: string; data: unknown }

export type Migrations = Record<number, (data: unknown) => unknown>; // key = version migrated FROM

export function memoryKV(): KV & { dump(): Record<string, string> } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

/** localStorage when usable, otherwise an in-memory fallback (flagged as unavailable). */
export function safeStorage(): { kv: KV; persistent: boolean } {
  try {
    const ls = globalThis.localStorage;
    const probe = "__optifact_probe__";
    ls.setItem(probe, "1"); ls.removeItem(probe);
    return { kv: ls, persistent: true };
  } catch {
    return { kv: memoryKV(), persistent: false };
  }
}

const isEnvelope = (x: unknown): x is Envelope =>
  !!x && typeof x === "object" && typeof (x as Envelope).v === "number" && Number.isInteger((x as Envelope).v) && "data" in (x as object);

export function loadVersioned<T>(kv: KV, key: string, version: number, validate: (d: unknown) => d is T, migrations: Migrations = {}): LoadResult<T> {
  let raw: string | null;
  try { raw = kv.getItem(key); } catch (e) { return { status: "unavailable", data: null, detail: (e as Error).message }; }
  if (raw === null) return { status: "empty", data: null };
  let env: unknown;
  try { env = JSON.parse(raw); } catch { return { status: "reset-corrupt", data: null, detail: "Stored data was not valid JSON" }; }
  if (!isEnvelope(env)) return { status: "reset-corrupt", data: null, detail: "Stored data has no version envelope" };
  if (env.v > version) return { status: "reset-version", data: null, fromVersion: env.v, detail: `Stored version ${env.v} is newer than supported ${version}` };
  let data: unknown = env.data;
  for (let v = env.v; v < version; v++) {
    const step = migrations[v];
    if (!step) return { status: "reset-version", data: null, fromVersion: env.v, detail: `No migration from version ${v}` };
    try { data = step(data); } catch (e) { return { status: "reset-corrupt", data: null, fromVersion: env.v, detail: `Migration from v${v} failed: ${(e as Error).message}` }; }
  }
  if (!validate(data)) return { status: "reset-corrupt", data: null, fromVersion: env.v, detail: "Stored data failed validation" };
  return { status: env.v === version ? "restored" : "migrated", data, fromVersion: env.v, savedAt: typeof env.savedAt === "string" ? env.savedAt : undefined };
}

export function saveVersioned(kv: KV, key: string, version: number, data: unknown): { ok: true } | { ok: false; error: string; quota: boolean } {
  try {
    kv.setItem(key, JSON.stringify({ v: version, savedAt: new Date().toISOString(), data } satisfies Envelope));
    return { ok: true };
  } catch (e) {
    const err = e as DOMException;
    const quota = err?.name === "QuotaExceededError" || err?.code === 22 || /quota/i.test(String(err?.message));
    return { ok: false, error: String(err?.message ?? e), quota };
  }
}

export function removeKey(kv: KV, key: string) { try { kv.removeItem(key); } catch { /* ignore */ } }
