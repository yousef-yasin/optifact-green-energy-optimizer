import { SITE } from "../data/mock/dataset";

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
  return withDay ? `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${t}` : t;
};

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function relTime(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const BAND_LABEL = { PEAK: "Peak", SHOULDER: "Shoulder", OFF_PEAK: "Off-peak" } as const;
