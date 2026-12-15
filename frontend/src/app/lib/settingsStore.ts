import type { Site, WorkspaceSettings } from "../data/types";
import { tr } from "../i18n/core";
import { type KV, type LoadStatus, loadVersioned, saveVersioned } from "../data/storage";

export const SETTINGS_KEY = "optifact.settings";
export const SETTINGS_VERSION = 3;
/** Pre-envelope key written by the first UI release (a bare settings object). */
export const LEGACY_SETTINGS_KEY = "optifact.settings.v1";

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  workspaceName: "Polymer Packaging Line", reviewer: "",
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

/**
 * Workspace name shown in the shell. The built-in default is the demo plant's name, so with a live backend it is replaced by the connected
 * plant's own name until someone saves a different one. `plant`: undefined while loading, null when it could not be loaded.
 */
export function workspaceLabel(s: Pick<WorkspaceSettings, "workspaceName">, source: "mock" | "api", plant: { site: Pick<Site, "name"> } | null | undefined): string {
  if (source === "mock" || s.workspaceName !== DEFAULT_SETTINGS.workspaceName) return tr(s.workspaceName);
  return plant === undefined ? "…" : plant?.site.name ? tr(plant.site.name) : tr("Plant name unavailable");
}

const isObj = (d: unknown): d is WorkspaceSettings => !!d && typeof d === "object" && !Array.isArray(d);
/**
 * Releases up to settings v2 shipped this demo name as the default reviewer, so a stored copy does not show that anyone chose it.
 * It is cleared once; a name entered from v3 on is kept, whatever it is.
 */
const OLD_DEFAULT_REVIEWER = "R. Khalil";
const dropDefaultReviewer = (d: unknown) => {
  const o = (d ?? {}) as Record<string, unknown>;
  return o.reviewer === OLD_DEFAULT_REVIEWER ? { ...o, reviewer: "" } : o;
};
/** v1 envelope (never shipped) had the same fields plus an unused `units` / `timezone`. */
const MIGRATIONS = { 1: (d: unknown) => { const { units: _u, timezone: _t, ...rest } = (d ?? {}) as Record<string, unknown>; return rest; }, 2: dropDefaultReviewer };

export interface SettingsLoad { settings: WorkspaceSettings; status: LoadStatus | "migrated-legacy"; detail?: string }

export function loadSettings(kv: KV): SettingsLoad {
  const r = loadVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, isObj, MIGRATIONS);
  if (r.data) return { settings: sanitizeSettings(r.data), status: r.status };
  if (r.status === "empty") {
    let legacy: string | null = null;
    try { legacy = kv.getItem(LEGACY_SETTINGS_KEY); } catch { /* unavailable */ }
    if (legacy !== null) {
      try {
        const settings = sanitizeSettings(dropDefaultReviewer(JSON.parse(legacy)));
        saveVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, settings);
        return { settings, status: "migrated-legacy" };
      } catch { return { settings: DEFAULT_SETTINGS, status: "reset-corrupt", detail: "Legacy settings were not valid JSON" }; }
    }
  }
  return { settings: DEFAULT_SETTINGS, status: r.status, detail: r.detail };
}

export const saveSettings = (kv: KV, s: WorkspaceSettings) => saveVersioned(kv, SETTINGS_KEY, SETTINGS_VERSION, sanitizeSettings(s));
