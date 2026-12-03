import { useState } from "react";
import { Link } from "react-router-dom";
import { Lock, PlayCircle } from "lucide-react";
import { api } from "../lib/api";
import { useActivePlan } from "../lib/hooks";
import { useMission } from "../lib/mission";
import { fmt, pct, when } from "../lib/format";
import EnergyChart from "../components/EnergyChart";
import { Button, Card, Delta, Empty, ErrorBox, PageHeader, SectionTitle, Stat, StatusBadge, SyntheticNotice } from "../components/ui";

export default function Execution() {
  const [v, setV] = useState(0);
  const { mission, detail, error } = useActivePlan(v);
  const { reviewer, setReviewer, refresh } = useMission();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} />;
  if (!mission) return <Empty title="No mission selected" />;
  if (!detail) return <Empty title="Execution locked">No validated plan exists for this mission.</Empty>;
  const { plan, baseline, execution } = detail;

  const release = async () => {
    setBusy(true); setErr(null);
    try { await api.execute(plan.id, reviewer.trim()); setV((x) => x + 1); await refresh(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (!execution) {
    const approved = plan.status === "APPROVED";
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Execution & Green Impact" title="Release to shop floor" right={<StatusBadge status={plan.status} />} />
        <Card className="flex flex-col items-center py-12 text-center">
          {approved ? <PlayCircle size={40} className="text-forest-600" /> : <Lock size={40} className="text-energy-500" />}
          <h2 className="mt-3 text-lg font-semibold text-forest-950">{approved ? "Plan approved: ready for release" : "Execution is locked"}</h2>
          <p className="mt-1 max-w-lg text-sm text-muted">{approved
            ? "Releasing creates a dispatch list for the shop floor (simulated in this prototype) and records the green impact of the approved plan."
            : `Plan ${plan.id} is ${plan.status.replace(/_/g, " ")}. Only a plan explicitly APPROVED by a named human reviewer can be executed. The API enforces this independently of the interface.`}</p>
          {approved ? (
            <div className="mt-5 flex items-center gap-2">
              <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="Released by (name)" className="rounded-lg border border-line px-3 py-2 text-sm" />
              <Button variant="energy" onClick={release} disabled={busy || !reviewer.trim()}><PlayCircle size={16} />Release approved plan</Button>
            </div>
          ) : plan.status === "PENDING_APPROVAL" && <Link to="/approval" className="mt-5"><Button>Go to approval</Button></Link>}
          <div className="mt-4 w-full max-w-lg"><ErrorBox error={err} /></div>
        </Card>
      </div>);
  }

  const cmp = execution.impact.comparison;
  const k = execution.impact.plan_kpis;
  const row = (key: string) => cmp?.rows.find((r) => r.key === key);
  const kwh = row("total_kwh"), cost = row("electricity_cost_jod"), peak = row("peak_kwh"), waste = row("waste_kg"), inten = row("energy_intensity_kwh_per_kg");

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Execution & Green Impact" title={`Plan ${plan.id} released`}
        sub={<>Released by <b>{execution.released_by}</b> at {when(execution.created_at)} · execution {execution.id} · {execution.status.replace(/_/g, " ").toLowerCase()}</>}
        right={<StatusBadge status="EXECUTED" />} />
      <SyntheticNotice text={execution.impact.note} />
      {cmp && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          <Stat label="Electricity avoided" accent="green" value={fmt(-(kwh?.delta ?? 0), 0)} unit="kWh" sub={<>{fmt(kwh?.baseline, 0)} → {fmt(kwh?.optimized, 0)} kWh · {pct(kwh?.delta_pct)}</>} />
          <Stat label="Electricity cost avoided" accent="orange" value={fmt(-(cost?.delta ?? 0), 2)} unit="JOD" sub={<>{pct(cost?.delta_pct)} · volume <Delta value={cmp.cost_decomposition.from_energy_volume_jod} d={2} /> · timing <Delta value={cmp.cost_decomposition.from_tariff_timing_jod} d={2} /></>} />
          <Stat label="Peak energy shifted" accent="orange" value={fmt(-(peak?.delta ?? 0), 0)} unit="kWh" sub={<>{fmt(peak?.baseline, 0)} → {fmt(peak?.optimized, 0)} kWh in PEAK</>} />
          <Stat label="Material waste avoided" accent="green" value={fmt(-(waste?.delta ?? 0), 1)} unit="kg" sub={<>{pct(waste?.delta_pct)} · yield {fmt(k.material_yield_pct, 2)}%</>} />
          <Stat label="Energy intensity" accent="green" value={fmt(inten?.optimized, 3)} unit="kWh/kg" sub={<>baseline {fmt(inten?.baseline, 3)} · {pct(inten?.delta_pct)}</>} />
        </div>)}
      <p className="text-xs text-muted">Negative “avoided” values would mean the approved plan uses more than the baseline; they are shown as-is, never hidden. {k.co2e ? `CO2e ${fmt(k.co2e.kg)} kg (${k.co2e.source}).` : "CO2e is not reported: no documented grid emission factor is configured."}</p>
      <Card>
        <SectionTitle title="Load profile of the released plan vs baseline" />
        <EnergyChart plan={detail.plan.kpis.hourly_profile} baseline={baseline?.kpis.hourly_profile} />
      </Card>
      <Card>
        <SectionTitle title="Dispatch list (simulated release)" sub={`${execution.dispatch_list.length} operations in start order`} />
        <div className="max-h-[440px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white"><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-2">#</th><th>Operation</th><th>Machine</th><th>Product</th><th className="text-right">Qty</th><th className="pl-4">Start</th><th>End</th></tr></thead>
            <tbody>{execution.dispatch_list.map((d, i) => (
              <tr key={d.op_id} className="border-b border-line/60"><td className="num py-1.5 text-muted">{i + 1}</td><td className="font-medium">{d.op_id}</td><td>{d.machine_id}</td><td className="text-muted">{d.product_id}</td>
                <td className="num text-right">{d.quantity.toLocaleString()}</td><td className="num pl-4">{d.start.replace("T", " ").slice(0, 16)}</td><td className="num">{d.end.replace("T", " ").slice(0, 16)}</td></tr>))}</tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
