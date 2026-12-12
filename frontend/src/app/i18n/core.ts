/**
 * Lightweight i18n core (no dependency). English source strings are the keys;
 * `AR` maps each key to Arabic. A missing Arabic entry falls back to English
 * (and is caught by tests/unit/i18n.test.ts, which scans the sources).
 *
 * Numbers, identifiers (PLN-…, IM-01, SO-104/FORM), units and URLs are passed
 * in as {placeholders} so they stay Latin/LTR-readable inside Arabic text.
 */
import { AR } from "./ar";
import type { KV } from "../data/storage";

export type Lang = "en" | "ar";
export const LANGS: { id: Lang; label: string; dir: "ltr" | "rtl"; locale: string }[] = [
  { id: "en", label: "English", dir: "ltr", locale: "en-GB" },
  // Arabic text with Latin digits — the convention for engineering/finance software in Jordan.
  { id: "ar", label: "العربية", dir: "rtl", locale: "ar-JO-u-nu-latn" },
];
export const LANG_KEY = "optifact.lang";

export type Vars = Record<string, string | number>;
const interpolate = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

export function translate(lang: Lang, key: string, vars?: Vars): string {
  const src = lang === "ar" ? (AR as Record<string, string>)[key] ?? key : key;
  return interpolate(src, vars);
}

// Module-level current language, so plain helpers (format.ts, toasts) follow the UI.
let current: Lang = "en";
export const getLang = () => current;
export const setCurrentLang = (l: Lang) => { current = l; };
/** Translate with the current language — for non-component code. Components use `useT()`. */
export const tr = (key: string, vars?: Vars) => translate(current, key, vars);
export const dirOf = (l: Lang) => LANGS.find((x) => x.id === l)!.dir;
export const localeOf = (l: Lang) => LANGS.find((x) => x.id === l)!.locale;

export const isLang = (x: unknown): x is Lang => x === "en" || x === "ar";

export function loadLang(kv: KV, fallback: Lang = "en"): Lang {
  try { const v = kv.getItem(LANG_KEY); return isLang(v) ? v : fallback; } catch { return fallback; }
}
export function saveLang(kv: KV, l: Lang): boolean {
  try { kv.setItem(LANG_KEY, l); return true; } catch { return false; }
}

/** Reflect the language on <html lang dir> so the browser, screen readers and CSS logical properties follow it. */
export function applyDocument(l: Lang, doc: Pick<Document, "documentElement"> | undefined = typeof document !== "undefined" ? document : undefined) {
  if (!doc) return;
  doc.documentElement.lang = l;
  doc.documentElement.dir = dirOf(l);
}
