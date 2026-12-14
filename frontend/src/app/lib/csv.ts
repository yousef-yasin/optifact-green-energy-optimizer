/** Text that a spreadsheet would run as a formula ("=…", "+…", "@…"); plain numbers such as "-12.30" are left alone. */
const isFormula = (s: string) => /^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s));

/** CSV with quoting; user-entered text (names, comments) can never start a formula. */
export const toCsv = (rows: (string | number)[][]): string => rows.map((r) => r.map((c) => {
  if (typeof c !== "string") return c;
  const s = isFormula(c) ? `'${c}` : c;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(",")).join("\n");
