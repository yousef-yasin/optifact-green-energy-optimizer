import { SITE } from "../data/mock/dataset";
import { getLang, localeOf, tr } from "../i18n/core";

export const fmt = (v: number | null | undefined, d = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export const signedPct = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`;
export const signed = (v: number, d = 0) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), d)}`;
export const deltaPct = (from: number, to: number) => (from === 0 ? 0 : ((to - from) / from) * 100);

const start = new Date(SITE.horizonStart).getTime();
export const hourDate = (h: number) => new Date(start + h * 3600e3);
export const hourLabel = (h: number, withDay = true) => {
  const d = hourDate(h);
  const t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return withDay ? `${d.toLocaleDateString(localeOf(getLang()), { weekday: "short" })} ${t}` : t;
};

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
