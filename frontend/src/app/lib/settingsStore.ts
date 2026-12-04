import type { WorkspaceSettings } from "../data/types";
import { type KV, type LoadStatus, loadVersioned, saveVersioned } from "../data/storage";

export const SETTINGS_KEY = "optifact.settings";
export const SETTINGS_VERSION = 2;
/** Pre-envelope key written by the first UI release (a bare settings object). */
export const LEGACY_SETTINGS_KEY = "optifact.settings.v1";

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: "Polymer Packaging Line", reviewer: "R. Khalil",
  defaultWeights: { cost: 0.35, energy: 0.3, waste: 0.2, peak: 0.15 }, timeLimitS: 30, workers: 8,
  requireCommentOnApprove: false, dualApprovalAbovePct: 15,
  reduceMotion: false, compact: false, demoLatencyMs: 450, demoFailRequests: false,
};

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, d: string, max = 60) => (typeof v === "string" && v.trim() ? v.slice(0, max) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** Field-by-field repair: bad or missing fields fall back to defaults, numbers are clamped. */
export function sanitizeSettings(x: unknown): WorkspaceSettings {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const w = (o.defaultWeights && typeof o.defaultWeights === "object" ? o.defaultWeights : {}) as Record<string, unknown>;
  const D = DEFAULT_SETTINGS;
  return {
    workspaceName: str(o.workspaceName, D.workspaceName), reviewer: str(o.reviewer, D.reviewer),
    defaultWeights: {
      cost: num(w.cost, D.defaultWeights.cost, 0, 1), energy: num(w.energy, D.defaultWeights.energy, 0, 1),
      waste: num(w.waste, D.defaultWeights.waste, 0, 1), peak: num(w.peak, D.defaultWeights.peak, 0, 1),
    },
    timeLimitS: num(o.timeLimitS, D.timeLimitS, 5, 300), workers: num(o.workers, D.workers, 1, 16),
    requireCommentOnApprove: bool(o.requireCommentOnApprove, D.requireCommentOnApprove),
    dualApprovalAbovePct: num(o.dualApprovalAbovePct, D.dualApprovalAbovePct, 5, 30),
    reduceMotion: bool(o.reduceMotion, D.reduceMotion), compact: bool(o.compact, D.compact),
    demoLatencyMs: num(o.demoLatencyMs, D.demoLatencyMs, 0, 2000), demoFailRequests: bool(o.demoFailRequests, D.demoFailRequests),
  };
}

const isObj = (d: unknown): d is WorkspaceSettings => !!d && typeof d === "object" && !Array.isArray(d);
/** v1 envelope (never shipped) had the same fields plus an unused `units` / `timezone`. */
const MIGRATIONS = { 1: (d: unknown) => { const { units: _u, timezone: _t, ...rest } = (d ?? {}) as Record<string, unknown>; return rest; } };

export interface SettingsLoad { settings: WorkspaceSettings; status: LoadStatus | "migrated-legacy"; detail?: string }

export function loadSettings(kv: KV): SettingsLoad {
  const r = loadVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, isObj, MIGRATIONS);
  if (r.data) return { settings: sanitizeSettings(r.data), status: r.status };
  if (r.status === "empty") {
    let legacy: string | null = null;
    try { legacy = kv.getItem(LEGACY_SETTINGS_KEY); } catch { /* unavailable */ }
    if (legacy !== null) {
      try {
        const settings = sanitizeSettings(JSON.parse(legacy));
        saveVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, settings);
        return { settings, status: "migrated-legacy" };
      } catch { return { settings: DEFAULT_SETTINGS, status: "reset-corrupt", detail: "Legacy settings were not valid JSON" }; }
    }
  }
  return { settings: DEFAULT_SETTINGS, status: r.status, detail: r.detail };
}

export const saveSettings = (kv: KV, s: WorkspaceSettings) => saveVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, sanitizeSettings(s));
