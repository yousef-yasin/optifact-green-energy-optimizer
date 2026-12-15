import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText, Printer, Search } from "lucide-react";
import { tr, translate } from "../i18n/core";
import { useT } from "../i18n/I18nProvider";
import { data } from "../data/service";
import { reportUrl } from "../../lib/api";
import type { AuditEvent, Plan, Site } from "../data/types";
import { detailLabel, eventLabel } from "../lib/audit";
import { useAsync } from "../lib/hooks";
import { rowLabel } from "../lib/planInsights";
import { useToast } from "../lib/settings";
import { dateTime, deltaPct, fmt, forHorizon, hourLabel, signedPct } from "../lib/format";
import { toCsv } from "../lib/csv";
import { COMPARE_ROWS, EnglishNote } from "../components/PlanViews";
import { Logo } from "../components/Shell";
import { Button, EmptyState, ErrorState, Ltr, PageHeader, Panel, Segmented, StatusBadge, cx, inputCls } from "../components/ui";

function download(name: string, rows: (string | number)[][]) {
  const csv = toCsv(rows);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function planCsv(p: Plan, site: Site | null) {
  const rows: (string | number)[][] = [["OPTIFACT plan report", p.id], ["Scenario", p.scenario.name], ["Status", p.status], ["Notice", site?.notice || "Unavailable"], []];
  rows.push(["Metric", "Unit", "Baseline", "Optimized", "Change %"]);
  for (const r of COMPARE_ROWS) { const a = r.get(p.baseline.kpis), b = r.get(p.optimized.kpis); rows.push([rowLabel(r, p.optimized.kpis, (key, vars) => translate("en", key, vars)), r.unit, a.toFixed(2), b.toFixed(2), deltaPct(a, b).toFixed(2)]); }
  rows.push([], ["Operation", "Order", "Product", "Machine", "Stage", "Start", "End", "Quantity", "kWh"]);
  for (const o of [...p.optimized.ops].sort((a, b) => a.start - b.start)) rows.push([o.opId, o.orderId, o.productId, o.machineId, o.stage, hourLabel(o.start), hourLabel(o.end), o.qty, o.kwh.toFixed(1)]);
  return rows;
}

/** `site`: undefined while loading, null when the plant data could not be loaded. */
function ReportDoc({ p, site }: { p: Plan; site: Site | null | undefined }) {
  const plantText = (v: string | undefined, missing: string) => (site === undefined ? "…" : tr(v || missing));
  const b = p.baseline.kpis, o = p.optimized.kpis;
  return (
    <article className="print-area rounded-2xl border border-line bg-[#0f110f] p-6 sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
        <div className="flex items-center gap-3"><Logo className="h-10 w-10" /><div><div className="text-sm font-semibold tracking-[.22em]">OPTIFACT</div><div className="text-xs text-muted">{tr("Optimization report")}</div></div></div>
        <div className="text-end text-xs text-muted"><div className="font-mono text-soft">RPT-{p.id.slice(4)}</div><div>{dateTime(p.createdAt)}</div><div className="mt-1"><StatusBadge status={p.status} /></div></div>
      </header>
      <section className="py-6">
        <div className="font-mono text-[11px] uppercase tracking-[.2em] text-lime/80"><bdi>{plantText(site?.name, "Plant name unavailable")}</bdi></div>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">{forHorizon(tr("{name}: {jod} JOD lower simulated electricity cost over 72 h", { name: tr(p.scenario.name), jod: fmt(b.costJod - o.costJod) }))}</h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-soft">
          {tr("Plan {id} reschedules {ops} operations across {machines} machines. Compared with the first-come-first-served baseline it uses {kwh} kWh less energy, cuts peak-band consumption by {peak} kWh and avoids {waste} kg of material waste, with {onTime} of {total} orders on time.", {
            id: p.id, ops: p.optimized.ops.length, machines: Object.keys(o.machineKwh).length, kwh: fmt(b.totalKwh - o.totalKwh),
            peak: fmt(b.peakKwh - o.peakKwh), waste: fmt(b.wasteKg - o.wasteKg), onTime: o.ordersOnTime, total: o.ordersTotal })}
        </p>
      </section>
      <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
        {[[tr("Energy"), `${fmt(o.totalKwh)} kWh`, deltaPct(b.totalKwh, o.totalKwh)], [tr("Cost"), `${fmt(o.costJod)} JOD`, deltaPct(b.costJod, o.costJod)], [tr("Peak energy"), `${fmt(o.peakKwh)} kWh`, deltaPct(b.peakKwh, o.peakKwh)], [tr("Waste"), `${fmt(o.wasteKg)} kg`, deltaPct(b.wasteKg, o.wasteKg)]].map(([l, v, d]) => (
          <div key={l as string} className="bg-[#0f110f] p-4"><div className="text-[11px] text-muted">{l}</div><div className="num mt-1 text-lg font-semibold"><Ltr>{v}</Ltr></div><div className={cx("num text-xs", (d as number) <= 0 ? "text-lime" : "text-amber")}>{tr("{d}% vs baseline", { d: `${(d as number) > 0 ? "+" : ""}${(d as number).toFixed(1)}` })}</div></div>
        ))}
      </section>
      <section className="mt-8">
        <h3 className="mb-3 text-sm font-semibold">{tr("Key performance indicators")}</h3>
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-start text-[11px] uppercase tracking-wider text-faint"><th className="py-2 font-medium">{tr("Metric")}</th><th className="py-2 text-end font-medium">{tr("Baseline")}</th><th className="py-2 text-end font-medium">{tr("Optimized")}</th><th className="py-2 text-end font-medium">Δ</th></tr></thead>
          <tbody>{COMPARE_ROWS.map((r) => { const a = r.get(b), z = r.get(o); return (
            <tr key={r.label} className="border-b border-line/50"><td className="py-2 text-soft">{rowLabel(r, o)} <span className="text-faint">{r.unit}</span></td><td className="num py-2 text-end font-mono text-muted">{fmt(a, r.d ?? 0)}</td><td className="num py-2 text-end font-mono">{fmt(z, r.d ?? 0)}</td><td className="num py-2 text-end font-mono text-soft">{signedPct(deltaPct(a, z))}</td></tr>
          ); })}</tbody>
        </table>
      </section>
      <section className="mt-8 grid gap-8 md:grid-cols-2">
        <div><h3 className="mb-3 text-sm font-semibold">{tr("Rationale")}</h3><EnglishNote /><ul lang="en" dir="ltr" className="space-y-2 text-sm leading-relaxed text-soft">{p.explanation.map((t, i) => <li key={i} className="flex gap-2"><span className="text-lime">—</span>{t}</li>)}</ul></div>
        <div>
          <h3 className="mb-3 text-sm font-semibold">{tr("Validation & governance")}</h3>
          <ul className="space-y-1.5 text-sm">{p.validation.map((c) => <li key={c.id} className="flex justify-between gap-3"><span className="text-soft">{tr(c.name)}</span><span className={c.passed ? "text-good" : "text-bad"}>{tr(c.passed ? "Pass" : "Fail")}</span></li>)}</ul>
          <div className="mt-4 rounded-lg border border-line p-3 text-xs text-muted">
            {p.decisions.length ? p.decisions.map((d, i) => <div key={i}>{tr("{action} by {who}", { action: tr(d.action === "APPROVE" ? "Approve" : d.action === "REJECT" ? "Reject" : "Modify"), who: d.reviewer })} · {dateTime(d.at)}{d.comment ? ` — “${d.comment}”` : ""}</div>) : tr("Awaiting human approval.")}
          </div>
        </div>
      </section>
      <footer className="mt-8 border-t border-line pt-4 text-[11px] leading-relaxed text-faint"><bdi>{plantText(site?.notice, "Plant notice unavailable.")}</bdi> <bdi>{plantText(site?.tariffNotice, "Tariff notice unavailable.")}</bdi></footer>
    </article>
  );
}

function AuditTable({ rows }: { rows: AuditEvent[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-sm">
        <thead><tr className="border-b border-line text-start text-[11px] uppercase tracking-wider text-faint"><th className="px-5 py-2 font-medium">{tr("Time")}</th><th className="py-2 pe-6 font-medium">{tr("Event")}</th><th className="py-2 pe-6 font-medium">{tr("Entity")}</th><th className="py-2 pe-6 font-medium">{tr("Actor")}</th><th className="py-2 pe-5 font-medium">{tr("Detail")}</th></tr></thead>
        <tbody>{rows.map((e) => (
          <tr key={e.id} className="border-b border-line/50 last:border-0 hover:bg-white/[.02]">
            <td className="whitespace-nowrap px-5 py-2.5 text-xs text-muted">{dateTime(e.ts)}</td>
            <td className="whitespace-nowrap py-2.5 pe-6 text-soft">{eventLabel(e.event)}<div className="font-mono text-[10px] text-faint">{e.event}</div></td>
            <td className="whitespace-nowrap py-2.5 pe-6 font-mono text-xs text-muted">{e.entity}</td>
            <td className="py-2.5 pe-6 text-soft"><bdi>{e.actor}</bdi></td>
            <td className="py-2.5 pe-5 text-muted"><bdi>{detailLabel(e.detail)}</bdi></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export default function Reports() {
  useT();
  const reports = useAsync(() => data.reports());
  const audit = useAsync(() => data.audit());
  const reference = useAsync(() => data.reference());
  const site = reference.data?.site ?? (reference.error ? null : undefined);
  const [tab, setTab] = useState<"reports" | "audit">("reports");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const toast = useToast();
  const list = useMemo(() => (reports.data ?? []).filter((r) => `${r.title} ${r.planId} ${r.author}`.toLowerCase().includes(q.toLowerCase())), [reports.data, q]);
  const planId = sel ?? list[0]?.planId ?? null;
  const plan = useAsync(() => (planId ? data.getPlan(planId) : Promise.resolve(null)), [planId]);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow={tr("Reports")} title={tr("Reports & audit")} description={tr(data.source === "api" ? "Plan reports as PDF, Excel and CSV, and the full decision trail." : "Board-ready plan reports and the full decision trail. PDF via print; CSV generated in the browser.")}
        actions={<Segmented label={tr("Reports view")} value={tab} onChange={(v) => { if (v === "audit") audit.reload(); setTab(v); /* a report downloaded a moment ago is an event too */ }} options={[{ value: "reports", label: tr("Plan reports") }, { value: "audit", label: tr("Audit trail") }]} />} />

      {tab === "audit" ? (
        <Panel index="02" title={tr("Audit trail")} subtitle={tr("Every dataset load, plan, decision and release")} pad={false}
          actions={audit.data && <Button size="sm" icon={<Download className="h-4 w-4" />} onClick={() => download("optifact_audit.csv", [["time", "event", "entity", "actor", "detail"], ...audit.data!.map((e) => [e.ts, e.event, e.entity, e.actor, e.detail])])}>{tr("Export CSV")}</Button>}>
          {audit.error ? <div className="p-5"><ErrorState message={audit.error} empty={audit.empty} onRetry={audit.reload} /></div> : !audit.data ? <div className="space-y-2 p-5">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-8" />)}</div>
            : audit.data.length === 0 ? <EmptyState title={tr("No events yet")} /> : <AuditTable rows={audit.data} />}
        </Panel>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[320px_1fr]">
          <Panel pad={false} className="no-print self-start">
            <div className="border-b border-line p-3">
              <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
                <input aria-label={tr("Search reports")} className={cx(inputCls, "ps-9")} placeholder={tr("Search reports")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
            </div>
            {reports.error ? <div className="p-4"><ErrorState message={reports.error} empty={reports.empty} onRetry={reports.reload} /></div> : !reports.data ? (
              <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-14" />)}</div>
            ) : list.length === 0 ? <EmptyState icon={<FileText className="h-5 w-5" />} title={tr("No reports found")} body={tr(q ? "No report matches your search." : "Run an optimization to generate the first report.")} /> : (
              <ul className="space-y-1 p-2">
                {list.map((r) => (
                  <li key={r.id}>
                    <button onClick={() => setSel(r.planId)} aria-current={planId === r.planId}
                      className={cx("flex w-full items-start gap-3 rounded-xl px-3 py-3 text-start transition", planId === r.planId ? "bg-white/[.05]" : "hover:bg-white/[.03]")}>
                      <FileText className={cx("mt-0.5 h-4 w-4 shrink-0", planId === r.planId ? "text-lime" : "text-faint")} />
                      <div className="min-w-0 flex-1"><div className="truncate text-sm text-ink">{r.title.endsWith(" — optimization report") ? tr("{name} — optimization report", { name: tr(r.title.slice(0, -" — optimization report".length)) }) : r.title}</div><div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-faint"><span className="font-mono">{r.id}</span><span>{dateTime(r.createdAt)}</span></div></div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <div className="min-w-0 space-y-3">
            {plan.data && (
              <div className="no-print flex flex-wrap items-center justify-end gap-2">
                <Button size="sm" icon={<Download className="h-4 w-4" />} disabled={site === undefined} onClick={() => { download(`OPTIFACT_${plan.data!.id}_report.csv`, planCsv(plan.data!, site ?? null)); toast("good", tr("CSV downloaded.")); }}>CSV</Button>
                {data.source === "api"
                  ? <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => window.open(reportUrl(plan.data!.id, "xlsx"), "_blank", "noopener")}>XLSX</Button>
                  : <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} disabled title={tr("Excel export is generated by the backend (/api/plans/{id}/report.xlsx); run with VITE_DATA_SOURCE=api")}>{tr("XLSX · needs backend")}</Button>}
                {data.source === "api" && <Button size="sm" variant="primary" icon={<FileText className="h-4 w-4" />} onClick={() => window.open(reportUrl(plan.data!.id, "pdf"), "_blank", "noopener")}>PDF</Button>}
                <Button size="sm" variant={data.source === "api" ? "secondary" : "primary"} icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{tr("Print / PDF")}</Button>
              </div>
            )}
            {plan.error ? <ErrorState message={plan.error} empty={plan.empty} onRetry={plan.reload} /> : plan.data ? <ReportDoc p={plan.data} site={site} /> : plan.loading || reports.loading ? <div className="skeleton h-[600px] rounded-2xl" /> : <Panel><EmptyState title={tr("Select a report")} /></Panel>}
          </div>
        </div>
      )}
    </div>
  );
}
