/** Readable text for audit-trail events: backend event codes and structured details. */
import { tr } from "../i18n/core";

/** "APPROVAL_REQUESTED" → "Approval requested" (an i18n key). */
export const humanizeCode = (code: string): string => code.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const eventLabel = (code: string): string => tr(humanizeCode(code));

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const words = (k: string) => k.replace(/_/g, " ");
function value(v: unknown, nested = false): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.length ? v.map((x) => value(x, true)).join(", ") : "—";
  if (!isObj(v)) return String(v);
  const s = Object.entries(v).map(([k, x]) => `${words(k)} ${value(x, true)}`).join(", ");
  return nested ? `(${s})` : s;
}

/** Backend `details` object as text: its main message when it has one, otherwise "key: value" pairs. Never raw JSON, never truncated. */
export function formatDetails(d: Record<string, unknown> | null | undefined): string {
  if (!d) return "—";
  for (const k of ["comment", "status", "summary", "message", "note", "name"]) if (typeof d[k] === "string" && d[k]) return d[k] as string;
  const entries = Object.entries(d);
  if (entries.length === 1 && isObj(entries[0][1])) return formatPairs(entries[0][1]);
  return formatPairs(d);
}
const formatPairs = (d: Record<string, unknown>): string => Object.entries(d).map(([k, v]) => `${words(k)}: ${value(v)}`).join(" · ") || "—";

/** Detail as shown on screen: status codes become labels, known sentences are translated, anything else stays as recorded. */
export const detailLabel = (detail: string): string => (/^[A-Z][A-Z_]+$/.test(detail) ? eventLabel(detail) : tr(detail));
