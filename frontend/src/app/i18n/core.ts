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

// Arabic text reorders "72 kWh" to "kWh 72" and "28 mm closure" to "mm closure 28". Unicode isolates (invisible) keep such runs intact.
const UNIT = "kWh/kg|JOD/kWh|kWh|kW|kg|JOD|pp|mm|ml|ms|L|h|s|%|×";
const QUANTITY = new RegExp(`(?<![\\w.,+\\u2212\\u2066\\u2068])[+\\u2212-]?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:${UNIT})(?![A-Za-z/])`, "g");
export const isolateQuantities = (s: string) => s.replace(QUANTITY, (m) => `\u2066${m}\u2069`);
/** Latin values that start or end with a digit or punctuation ("28 mm closure, blue", "Molder 350t (legacy)") would be split apart. */
const isolateVar = (v: string | number) =>
  typeof v === "string" && /[A-Za-z]/.test(v) && !/[\u0600-\u06ff\u2066-\u2069]/.test(v) && /^[^A-Za-z]|[^A-Za-z0-9]$/.test(v) ? `\u2068${v}\u2069` : v;

export function translate(lang: Lang, key: string, vars?: Vars): string {
  if (lang !== "ar") return interpolate(key, vars);
  const src = (AR as Record<string, string>)[key];
  if (src === undefined) return interpolate(key, vars); // shown in English, unchanged
  return isolateQuantities(interpolate(src, vars && Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, isolateVar(v)]))));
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
