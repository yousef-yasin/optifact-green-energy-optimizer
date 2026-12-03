import { Link } from "react-router-dom";
import { ArrowRight, Cpu, Factory, Leaf, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { usePoll } from "../lib/mission";
import { fmt, pct, when } from "../lib/format";
import { Badge, Button, Card, Delta, ErrorBox, PageHeader, SectionTitle, Stat, StatusBadge, SyntheticNotice } from "../components/ui";

export default function Overview() {
  const { data, error } = usePoll(() => api.overview(), [], 5000);
  if (error) return <ErrorBox error={`Backend not reachable: ${error}. Start it with scripts\\start.ps1.`} />;
  if (!data) return <div className="text-sm text-muted">Loading factory…</div>;
  const lp = data.latest_plan;
  const k = lp?.kpis;
  const b = lp?.baseline_kpis;
  const d = (key: keyof NonNullable<typeof k>) => (k && b ? ((k[key] as number) - (b[key] as number)) : 0);
  const dp = (key: keyof NonNullable<typeof k>) => (k && b && (b[key] as number) ? (d(key) / (b[key] as number)) * 100 : null);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Factory Overview" title={data.factory.name}
        sub={<>{data.factory.sector} · {data.factory.location_label} · horizon {data.factory.horizon_hours} h from {new Date(data.factory.horizon_start).toLocaleString("en-GB", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} in {data.factory.slot_minutes}-min slots</>}
        right={<Link to="/mission"><Button variant="energy"><Leaf size={16} />Launch green mission</Button></Link>} />
      <SyntheticNotice text={`${data.factory.data_notice} ${data.factory.tariff_notice}`} />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Machines" value={data.counts.machines} sub="4 forming · 2 finishing" />
        <Stat label="Open orders" value={data.counts.orders} sub={`${data.counts.units_ordered.toLocaleString()} units`} />
        <Stat label="Products" value={data.counts.products} />
        <Stat label="Materials" value={data.counts.materials} sub="resins & masterbatch" />
        <Stat label="Maintenance windows" value={data.counts.maintenance_windows} />
        <Stat label="Awaiting approval" value={data.pending_approvals} accent={data.pending_approvals ? "orange" : undefined}
          sub={`${data.executions} plan(s) executed`} />
      </div>

      <Card>
        <SectionTitle title={lp ? `Latest plan ${lp.plan_id}` : "No optimized plan yet"}
          sub={lp ? "Simulated KPIs of the most recent approvable/approved plan vs the EDD dispatching baseline. kWh and JOD are reported separately." : "Run a Green Optimization Mission to generate a CP-SAT plan."}
          right={lp && <div className="flex items-center gap-2"><StatusBadge status={lp.status} />
            <Link to="/results"><Button variant="secondary">Open results<ArrowRight size={14} /></Button></Link></div>} />
        {k && b ? (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            <Stat label="Electricity" value={fmt(k.total_kwh, 0)} unit="kWh" accent="green" sub={<><Delta value={d("total_kwh")} unit="kWh" d={0} /> · {pct(dp("total_kwh"))}</>} />
            <Stat label="Electricity cost" value={fmt(k.electricity_cost_jod, 2)} unit="JOD" accent="orange" sub={<><Delta value={d("electricity_cost_jod")} unit="JOD" d={2} /> · {pct(dp("electricity_cost_jod"))}</>} />
            <Stat label="Peak-period energy" value={fmt(k.peak_kwh, 0)} unit="kWh" accent="orange" sub={<><Delta value={d("peak_kwh")} unit="kWh" d={0} /> · {pct(dp("peak_kwh"))}</>} />
            <Stat label="Material waste" value={fmt(k.waste_kg, 1)} unit="kg" accent="green" sub={<><Delta value={d("waste_kg")} unit="kg" /> · {pct(dp("waste_kg"))}</>} />
            <Stat label="Energy intensity" value={fmt(k.energy_intensity_kwh_per_kg, 3)} unit="kWh/kg" accent="green" sub={<><Delta value={d("energy_intensity_kwh_per_kg")} d={3} /> · {pct(dp("energy_intensity_kwh_per_kg"))}</>} />
          </div>
        ) : (
          <div className="flex items-center justify-between rounded-lg bg-surface px-4 py-6 text-sm text-muted">
            Nothing has been optimized yet.
            <Link to="/mission"><Button>Configure mission<ArrowRight size={14} /></Button></Link>
          </div>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <SectionTitle title="Machine fleet" sub="Energy profiles are part of the optimization model (synthetic values)." />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-muted">
                <th className="py-2 pr-3">Machine</th><th className="pr-3">Stage</th><th className="pr-3">Technology</th>
                <th className="pr-3 text-right">Nominal kW</th><th className="pr-3 text-right">Standby kW</th><th className="text-right">Changeover kW</th></tr></thead>
              <tbody>
                {data.machines.map((m) => (
                  <tr key={m.id} className="border-b border-line/60 last:border-0">
                    <td className="py-2.5 pr-3"><div className="flex items-center gap-2">
                      {m.stage === "FORMING" ? <Factory size={15} className="text-forest-600" /> : <Cpu size={15} className="text-energy-500" />}
                      <div><div className="font-semibold">{m.id}</div><div className="text-xs text-muted">{m.name}</div></div></div></td>
                    <td className="pr-3"><Badge tone={m.stage === "FORMING" ? "green" : "orange"}>{m.stage}</Badge></td>
                    <td className="pr-3 text-muted">{m.technology} · {m.commissioning_year}</td>
                    <td className="num pr-3 text-right">{m.nominal_kw}</td><td className="num pr-3 text-right">{m.standby_kw}</td>
                    <td className="num text-right">{m.changeover_kw || "–"}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <SectionTitle title="Recent missions" right={<Link to="/agents" className="text-xs font-medium text-forest-700 hover:underline">Agent control center →</Link>} />
          {data.recent_missions.length === 0 && <div className="text-sm text-muted">No missions yet.</div>}
          <ul className="divide-y divide-line">
            {data.recent_missions.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0"><div className="truncate text-sm font-medium">{m.name}</div>
                  <div className="text-xs text-muted">{m.id} · {when(m.created_at)} · weights C{m.config.weights.cost}/E{m.config.weights.energy}/W{m.config.weights.waste}/P{m.config.weights.peak}</div></div>
                <StatusBadge status={m.status} />
              </li>))}
          </ul>
          <div className="mt-4 flex items-start gap-2 rounded-lg bg-forest-50 p-3 text-xs text-forest-800">
            <Wrench size={14} className="mt-0.5 shrink-0" />
            <span>CO2e: {data.factory.grid_emission_factor_kg_per_kwh != null && data.factory.emission_factor_source
              ? `factor ${data.factory.grid_emission_factor_kg_per_kwh} kg/kWh (${data.factory.emission_factor_source})`
              : "not reported: no documented grid emission factor is configured for this dataset."}</span>
          </div>
        </Card>
      </div>
    </div>
  );
}
