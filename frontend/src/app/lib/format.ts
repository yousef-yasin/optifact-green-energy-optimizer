import { getLang, localeOf, tr } from "../i18n/core";

export const fmt = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Keep a signed number or unit in left-to-right order inside Arabic text ("−17.4%", not "17.4%−"). */
export const ltr = (s: string) => `\u2066${s}\u2069`;

export const signedPct = (v: number, d = 1) => ltr(`${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
export const signed = (v: number, d = 0) => ltr(`${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), d)}`);
export const deltaPct = (from: number, to: number) => (from === 0 ? 0 : ((to - from) / from) * 100);

/**
 * Calendar start of the planning horizon, set by the active data source from the plant it loaded.
 * Until it is known (or when the source has none) hours are labelled "Day 1 06:00": a weekday is never invented.
 */
let start: number | null = null;
let horizonHours = 72;
/** UI labels are written for the 72 h demo horizon; show the loaded plant's own length instead. */
export const forHorizon = (label: string) => label.replace(/(?<!\d)72(?=\s(?:h\b|hour|ساعة))/, String(horizonHours));
export const setHorizonStart = (iso: string | null | undefined, hours?: number) => {
  if (hours) horizonHours = hours;
  const t = iso ? new Date(iso).getTime() : NaN;
  start = Number.isNaN(t) ? null : t;
};
const pad = (n: number) => String(n).padStart(2, "0");
const timeOf = (h: number) => {
  if (start === null) return `${pad(Math.floor(h) % 24)}:${pad(Math.round((h % 1) * 60))}`;
  const d = new Date(start + h * 3600e3);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const dayLabel = (h: number) => start === null
  ? tr("Day {n}", { n: Math.floor(h / 24) + 1 })
  : new Date(start + h * 3600e3).toLocaleDateString(localeOf(getLang()), { weekday: "short" });
export const hourLabel = (h: number, withDay = true) => (withDay ? `${dayLabel(h)} ${timeOf(h)}` : timeOf(h));
/** "Mon 13:00–17:00": the two times stay in left-to-right order inside Arabic text. */
export const hourRange = (a: number, b: number) => `${dayLabel(a)} ${ltr(`${timeOf(a)}–${timeOf(b)}`)}`;

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString(localeOf(getLang()), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function relTime(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return tr("just now");
  if (s < 3600) return tr("{n} min ago", { n: Math.floor(s / 60) });
  if (s < 86400) return tr("{n} h ago", { n: Math.floor(s / 3600) });
  return tr("{n} d ago", { n: Math.floor(s / 86400) });
}

/** Tariff band names in the active language (getters, so they follow a language switch). */
export const BAND_LABEL: Readonly<Record<"PEAK" | "SHOULDER" | "OFF_PEAK", string>> = {
  get PEAK() { return tr("Peak"); }, get SHOULDER() { return tr("Shoulder"); }, get OFF_PEAK() { return tr("Off-peak"); },
};
