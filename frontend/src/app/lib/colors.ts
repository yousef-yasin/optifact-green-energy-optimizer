// Categorical palette validated with the dataviz validator (dark mode, surface #121412):
// lightness band, chroma, adjacent CVD ΔE ≥ 8, normal-vision floor, contrast — all PASS.
export const CATEGORICAL = ["#86ad1c", "#3f9fd6", "#cc7f22", "#9a7ce6", "#e06a5a", "#22a88b"];

export const FAMILY_ORDER = ["CAP28", "CAP38", "CTN500", "CTN1000", "PAIL5", "BTL1L"];
export const FAMILY_LABEL: Record<string, string> = {
  CAP28: "28 mm caps", CAP38: "38 mm caps", CTN500: "500 ml containers", CTN1000: "1 L containers", PAIL5: "5 L pails", BTL1L: "1 L bottles",
};
/** Known ids keep their validated colour; ids the palette has not seen get a stable one, and a missing id is neutral grey. */
const colorOf = (order: string[], id: string | null | undefined) => {
  if (!id) return "#848d82";
  const i = order.indexOf(id);
  return CATEGORICAL[i >= 0 ? i : [...id].reduce((t, c) => t + c.charCodeAt(0), 0) % CATEGORICAL.length];
};
export const familyColor = (f: string | null | undefined) => colorOf(FAMILY_ORDER, f);

const MACHINE_ORDER = ["IM-01", "IM-02", "IM-03", "BM-01", "PK-01", "PK-02"];
export const machineColor = (id: string) => colorOf(MACHINE_ORDER, id);

export const SERIES = { optimized: "#c6f432", baseline: "#7d867c" };
export const BAND_FILL = { PEAK: "rgba(242,169,59,0.12)", SHOULDER: "rgba(255,255,255,0.012)", OFF_PEAK: "rgba(198,244,50,0.05)" };
export const BAND_SOLID = { PEAK: "#f2a93b", SHOULDER: "#59625a", OFF_PEAK: "#86ad1c" };
