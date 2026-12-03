export const fmt = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined || Number.isNaN(v) ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;

export const signed = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), d)}`;

export function slotToDate(startIso: string, slot: number, slotMinutes: number) {
  return new Date(new Date(startIso).getTime() + slot * slotMinutes * 60000);
}

export function clock(startIso: string, slot: number, slotMinutes: number) {
  const d = slotToDate(startIso, slot, slotMinutes);
  const day = d.toLocaleDateString("en-GB", { weekday: "short" });
  return `${day} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export const when = (iso: string) => new Date(iso + (iso.endsWith("Z") ? "" : "Z")).toLocaleString("en-GB", {
  day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// Product-family palette: validated (dataviz validate_palette.js, light mode): CVD + normal-vision separation PASS
export const FAMILY_COLORS: Record<string, string> = {
  CAP28: "#16824f", CAP38: "#2a78c2", CTN500: "#c2410c", CTN1000: "#7c4dcc", PAIL5: "#b8860b", BTL1L: "#0b8fa3",
};
export const familyOf = (productId: string) => {
  const [a, b] = productId.split("-");
  if (a === "CAP") return `CAP${b}`;
  if (a === "CTN") return `CTN${b}`;
  if (a === "PAIL") return "PAIL5";
  if (a === "BTL") return "BTL1L";
  return a;
};

export const BAND_COLORS: Record<string, string> = { PEAK: "#f28c28", SHOULDER: "#e9e4d3", OFF_PEAK: "#7fd1a4" };
export const BAND_LABEL: Record<string, string> = { PEAK: "Peak", SHOULDER: "Shoulder", OFF_PEAK: "Off-peak" };
