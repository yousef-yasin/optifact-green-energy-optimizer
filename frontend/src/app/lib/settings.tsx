import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { WorkspaceSettings } from "../data/types";
import { mockConfig } from "../data/mock/config";
import { safeStorage } from "../data/storage";
import { tr } from "../i18n/core";
import { DEFAULT_SETTINGS, type SettingsLoad, loadSettings, sanitizeSettings, saveSettings } from "./settingsStore";

export { DEFAULT_SETTINGS };

/** Apply runtime-affecting settings immediately (before any page issues its first request). */
function applyRuntime(s: WorkspaceSettings) {
  mockConfig.latencyMs = s.demoLatencyMs;
  mockConfig.fail = s.demoFailRequests;
  document.documentElement.classList.toggle("reduce-motion", s.reduceMotion);
}

const store = safeStorage();
let initial: SettingsLoad | null = null;
function load(): WorkspaceSettings {
  initial ??= loadSettings(store.kv);
  applyRuntime(initial.settings);
  return initial.settings;
}

interface Ctx {
  settings: WorkspaceSettings;
  /** Returns an error message when the browser refused to store the settings. */
  save: (s: WorkspaceSettings) => string | null;
  reset: () => string | null;
  loadStatus: SettingsLoad["status"]; persistent: boolean;
}
const SettingsCtx = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(load);
  const save = useCallback((raw: WorkspaceSettings) => {
    const s = sanitizeSettings(raw);
    applyRuntime(s); setSettings(s);
    const r = saveSettings(store.kv, s);
    return r.ok ? null : tr("Settings apply to this session but could not be stored: {error}", { error: r.error ?? "" });
  }, []);
  const reset = useCallback(() => save(DEFAULT_SETTINGS), [save]);
  const v = useMemo(() => ({ settings, save, reset, loadStatus: initial?.status ?? "empty", persistent: store.persistent }), [settings, save, reset]);
  return <SettingsCtx.Provider value={v}>{children}</SettingsCtx.Provider>;
}

export const useSettings = () => {
  const c = useContext(SettingsCtx);
  if (!c) throw new Error("useSettings outside provider");
  return c;
};

// ── toasts ────────────────────────────────────────────────────────────────
type Toast = { id: number; tone: "good" | "bad" | "info"; text: string };
const ToastCtx = createContext<(tone: Toast["tone"], text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast["tone"], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-20 end-4 z-[60] flex flex-col gap-2 lg:bottom-6" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="glass animate-fade-up pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-xl border border-line-strong px-4 py-3 text-sm shadow-2xl shadow-black/50">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${t.tone === "good" ? "bg-good" : t.tone === "bad" ? "bg-bad" : "bg-info"}`} />
            <span className="text-soft">{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
