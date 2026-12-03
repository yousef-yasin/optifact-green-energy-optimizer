import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, XCircle } from "lucide-react";
import { useActivePlan, useDataset } from "../lib/hooks";
import { fmt, pct } from "../lib/format";
import type { Comparison, Plan } from "../lib/api";
import Gantt from "../components/Gantt";
import EnergyChart from "../components/EnergyChart";
import { Badge, Button, Card, Delta, Empty, ErrorBox, PageHeader, SectionTitle, StatusBadge } from "../components/ui";

export function ComparisonTable({ cmp }: { cmp: Comparison }) {
  const higherIsBetter = new Set(["material_yield_pct"]);
  return (
    <table className="w-full text-sm">
      <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-muted">
        <th className="py-2">Indicator</th><th className="text-right">Baseline (EDD)</th><th className="text-right">Optimized</th><th className="text-right">Change</th><th className="text-right">%</th></tr></thead>
      <tbody>
        {cmp.rows.map((r) => (
          <tr key={r.key} className="border-b border-line/60 last:border-0">
            <td className="py-2">{r.label} <span className="text-xs text-muted">({r.unit})</span></td>
            <td className="num text-right text-muted">{fmt(r.baseline, r.unit === "count" ? 0 : 2)}</td>
            <td className="num text-right font-semibold">{fmt(r.optimized, r.unit === "count" ? 0 : 2)}</td>
            <td className="text-right"><Delta value={r.delta} d={r.unit === "count" ? 0 : 2} goodWhenNegative={!higherIsBetter.has(r.key)} /></td>
            <td className="num text-right text-xs text-muted">{pct(r.delta_pct)}</td>
          </tr>))}
      </tbody>
    </table>
  );
}

export function SolverCard({ plan }: { plan: Plan }) {
  const s = plan.solver;
  if (!s) return null;
  return (
    <Card>
      <SectionTitle title="Solver" sub={s.engine} right={<StatusBadge status={s.status} />} />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
        {[["Objective", s.objective_value?.toLocaleString()], ["Proven bound", s.best_bound?.toLocaleString()],
          ["Gap to bound", s.gap_pct != null ? `${s.gap_pct}%` : "–"], ["Runtime", `${s.wall_time_s} s / ${s.time_limit_s} s`],
          ["Variables", s.num_variables.toLocaleString()], ["Constraints", s.num_constraints.toLocaleString()],
          ["Workers", s.workers], ["Warm start", s.hint_used ? "baseline plan" : "none"]].map(([k, v]) => (
          <div key={String(k)}><dt className="text-[11px] uppercase tracking-wider text-muted">{k}</dt><dd className="num font-medium">{v ?? "–"}</dd></div>))}
      </dl>
      <p className="mt-3 text-xs text-muted">
        {s.status === "OPTIMAL" ? "Proven optimal for the weighted objective." :
          s.status === "FEASIBLE" ? "Feasible and verified, but not proven optimal within the time limit. The gap is the maximum possible remaining improvement of the objective." : ""}
      </p>
    </Card>
  );
}

export function ValidationList({ plan }: { plan: Plan }) {
  return (
    <Card>
      <SectionTitle title="Independent validation" sub={plan.validation.summary}
        right={plan.validation.passed ? <Badge tone="green">ALL PASS</Badge> : <Badge tone="red">VIOLATIONS</Badge>} />
      <ul className="space-y-1.5">
        {plan.validation.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-sm">
            {c.passed ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-forest-600" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />}
            <div><span className="font-mono text-[11px] text-muted">{c.id}</span> {c.name}
              {!c.passed && <ul className="mt-1 list-disc pl-4 text-xs text-red-700">{c.violations.slice(0, 4).map((v, i) => <li key={i}>{v}</li>)}</ul>}</div>
          </li>))}
      </ul>
    </Card>
  );
}

export default function Results() {
  const { mission, detail, error } = useActivePlan();
  const { dataset } = useDataset();
  const [view, setView] = useState<"plan" | "baseline">("plan");
  if (error) return <ErrorBox error={error} />;
  if (!mission) return <Empty title="No mission selected">Launch a mission to see results.</Empty>;
  if (mission.status === "RUNNING" || mission.status === "CREATED") return <Empty title="Mission still running">Agents are working. Follow along in the AI Agent Control Center.</Empty>;
  if (!detail || !dataset) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Optimization Results" title={mission.name} right={<StatusBadge status={mission.status} />} />
        <Card><SectionTitle title="No approvable plan was produced" />
          <p className="whitespace-pre-wrap text-sm text-muted">{mission.error ?? "See the agent trace for details."}</p>
          <Link to="/agents" className="mt-3 inline-block"><Button variant="secondary">Open agent trace</Button></Link></Card>
      </div>);
  }
  const { plan, baseline } = detail;
  const shown = view === "plan" || !baseline ? plan : baseline;
  const cmp = plan.explanation?.comparison;
  const k = plan.kpis;
  const b = baseline?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Optimization Results" title={`${mission.name}`}
        sub={<>Plan {plan.id} · version {plan.version} · {plan.kind.toLowerCase()} · simulated on synthetic data</>}
        right={<div className="flex items-center gap-2"><StatusBadge status={plan.status} />
          {plan.status === "PENDING_APPROVAL" && <Link to="/approval"><Button variant="energy">Go to approval</Button></Link>}</div>} />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        {[
          ["Electricity", fmt(k.total_kwh, 0), "kWh", b && k.total_kwh - b.total_kwh, 0],
          ["Electricity cost", fmt(k.electricity_cost_jod, 2), "JOD", b && k.electricity_cost_jod - b.electricity_cost_jod, 2],
          ["Peak-period energy", fmt(k.peak_kwh, 0), "kWh", b && k.peak_kwh - b.peak_kwh, 0],
          ["Material waste", fmt(k.waste_kg, 1), "kg", b && k.waste_kg - b.waste_kg, 1],
          ["Energy intensity", fmt(k.energy_intensity_kwh_per_kg, 3), "kWh/kg", b && k.energy_intensity_kwh_per_kg - b.energy_intensity_kwh_per_kg, 3],
          ["On-time orders", `${k.orders_on_time}/${k.orders_total}`, "", null, 0],
        ].map(([label, v, unit, d, dec]) => (
          <Card key={String(label)} className="!p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted">{label}</div>
            <div className="mt-1 flex items-baseline gap-1"><span className="num text-xl font-semibold text-forest-950">{v}</span><span className="text-xs text-muted">{unit}</span></div>
            {typeof d === "number" && <div className="mt-0.5 text-xs">vs baseline <Delta value={d} d={Number(dec)} /></div>}
          </Card>))}
      </div>

      <Card>
        <SectionTitle title="Production schedule (Gantt)" sub="Hover any bar for timing, energy and due date. Hatched = changeover, grey stripes = maintenance."
          right={baseline && <div className="flex rounded-lg bg-surface p-0.5 text-xs">
            {(["plan", "baseline"] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 ${view === v ? "bg-white font-semibold shadow-sm" : "text-muted"}`}>{v === "plan" ? "Optimized plan" : "Baseline (EDD)"}</button>)}
          </div>} />
        <Gantt plan={shown} dataset={dataset} />
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <SectionTitle title="Hourly electricity profile" sub="One axis (kWh per hour). Orange shading = PEAK tariff, green = OFF-PEAK." />
          <EnergyChart plan={k.hourly_profile} baseline={b?.hourly_profile} />
        </Card>
        <SolverCard plan={plan} />
      </div>

      {cmp && (
        <div className="grid gap-6 xl:grid-cols-3">
          <Card className="xl:col-span-2"><SectionTitle title="Baseline vs optimized" sub="Baseline = Earliest-Due-Date dispatching on the earliest-finishing machine (simulated reference)." /><ComparisonTable cmp={cmp} /></Card>
          <Card>
            <SectionTitle title="Where the change comes from" />
            <div className="space-y-3 text-sm">
              <div><div className="text-[11px] uppercase tracking-wider text-muted">kWh</div>
                <div className="flex justify-between"><span>Machine selection (process)</span><Delta value={cmp.kwh_decomposition.process_kwh_delta} unit="kWh" /></div>
                <div className="flex justify-between"><span>Changeovers</span><Delta value={cmp.kwh_decomposition.changeover_kwh_delta} unit="kWh" /></div></div>
              <div><div className="text-[11px] uppercase tracking-wider text-muted">Electricity cost</div>
                <div className="flex justify-between"><span>Less energy used</span><Delta value={cmp.cost_decomposition.from_energy_volume_jod} unit="JOD" d={2} /></div>
                <div className="flex justify-between"><span>Tariff timing (load shifting)</span><Delta value={cmp.cost_decomposition.from_tariff_timing_jod} unit="JOD" d={2} /></div></div>
              <div><div className="text-[11px] uppercase tracking-wider text-muted">Waste</div>
                <div className="flex justify-between"><span>Scrap (machine yield)</span><Delta value={cmp.waste_decomposition.scrap_kg_delta} unit="kg" /></div>
                <div className="flex justify-between"><span>Purge (changeover sequence)</span><Delta value={cmp.waste_decomposition.purge_kg_delta} unit="kg" /></div></div>
              <p className="text-xs text-muted">{k.co2e ? `CO2e ${fmt(k.co2e.kg)} kg (${k.co2e.source}).` : "CO2e not reported: no documented emission factor configured."}</p>
            </div>
          </Card>
        </div>)}

      <div className="grid gap-6 xl:grid-cols-2">
        {plan.explanation && (
          <Card>
            <SectionTitle title="Decision explanation" right={<Badge tone={plan.explanation.source === "llm" ? "blue" : "gray"}>{plan.explanation.source === "llm" ? `LLM · ${plan.explanation.model} · grounded` : "deterministic"}</Badge>} />
            <p className="text-sm leading-relaxed text-ink">{plan.explanation.text}</p>
            {plan.explanation.llm_detail && <p className="mt-2 text-[11px] text-muted">{plan.explanation.llm_detail}</p>}
          </Card>)}
        <ValidationList plan={plan} />
      </div>
    </div>
  );
}
