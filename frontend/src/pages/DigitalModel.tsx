import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useDataset } from "../lib/hooks";
import { BAND_COLORS, BAND_LABEL, fmt } from "../lib/format";
import { Badge, Card, ErrorBox, PageHeader, SectionTitle, SyntheticNotice } from "../components/ui";

const TABS = ["Routings & energy", "Orders", "Materials", "Tariff", "Maintenance & shifts", "Changeovers"] as const;

export default function DigitalModel() {
  const { dataset: ds, error } = useDataset();
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0]);
  if (error) return <ErrorBox error={error} />;
  if (!ds) return <div className="text-sm text-muted">Loading digital model…</div>;
  const forming = ds.machines.filter((m) => m.stage === "FORMING");
  const finishing = ds.machines.filter((m) => m.stage === "FINISHING");
  const H = ds.info.horizon_hours;

  const routing = (p: string, m: string) => ds.routings.find((r) => r.product_id === p && r.machine_id === m);
  const kwhPer1000 = (p: string, m: string) => {
    const r = routing(p, m);
    return r ? (r.run_kw / (r.rate_units_per_hour * (1 - r.scrap_rate))) * 1000 : null;
  };

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Factory Digital Model" title="Machines, routings, energy profiles and constraints"
        sub="Everything the agents and the CP-SAT model reason about, exactly as loaded from datasets/demo_factory." />
      <SyntheticNotice text={ds.info.data_notice} />

      <Card pad={false}>
        <div className="flex flex-wrap gap-1 border-b border-line px-3 pt-3">
          {TABS.map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`rounded-t-lg px-3.5 py-2 text-sm transition ${tab === t ? "border-b-2 border-energy-500 font-semibold text-forest-950" : "text-muted hover:text-ink"}`}>{t}</button>
          ))}
        </div>
        <div className="p-5">
          {tab === "Routings & energy" && (
            <div className="space-y-6">
              <div>
                <SectionTitle title="Specific forming energy (kWh per 1,000 good units)" sub="Lower is greener. Blank = product cannot run on that machine. Scrap rate in brackets." />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                      <th className="py-2 pr-3">Product</th><th className="pr-3">Mass</th>
                      {forming.map((m) => <th key={m.id} className="pr-3 text-right">{m.id}<div className="font-normal normal-case">{m.technology}</div></th>)}</tr></thead>
                    <tbody>
                      {ds.products.map((p) => {
                        const vals = forming.map((m) => kwhPer1000(p.id, m.id)).filter((v): v is number => v !== null);
                        const best = Math.min(...vals);
                        return (
                          <tr key={p.id} className="border-t border-line/70">
                            <td className="py-2 pr-3"><div className="font-medium">{p.id}</div><div className="text-xs text-muted">{p.name}</div></td>
                            <td className="num pr-3 text-muted">{p.unit_mass_g} g</td>
                            {forming.map((m) => {
                              const v = kwhPer1000(p.id, m.id);
                              const r = routing(p.id, m.id);
                              return (
                                <td key={m.id} className="pr-3 text-right">
                                  {v === null ? <span className="text-stone-300">–</span> : (
                                    <span className={`num inline-block rounded-md px-2 py-1 ${v === best && vals.length > 1 ? "bg-forest-50 font-semibold text-forest-700 ring-1 ring-forest-100" : ""}`}>
                                      {fmt(v, 2)} <span className="text-[10px] text-muted">({fmt((r?.scrap_rate ?? 0) * 100, 1)}%)</span>
                                    </span>)}
                                </td>);
                            })}
                          </tr>);
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div>
                <SectionTitle title="Finishing lines" sub="Every product can be finished on either line; PK-02 is slower but draws less power." />
                <div className="grid gap-3 md:grid-cols-2">
                  {finishing.map((m) => (
                    <div key={m.id} className="rounded-lg border border-line p-3 text-sm">
                      <div className="font-semibold">{m.id} · {m.name}</div>
                      <div className="text-xs text-muted">{m.technology} · nominal {m.nominal_kw} kW · staffed 06:00–22:00</div>
                    </div>))}
                </div>
              </div>
            </div>
          )}

          {tab === "Orders" && (
            <div>
              <SectionTitle title="Order windows" sub="Bar spans release → due (hours from horizon start). Deadlines are hard constraints." />
              <div className="space-y-1.5">
                {ds.orders.map((o) => (
                  <div key={o.id} className="flex items-center gap-3 text-sm">
                    <div className="w-56 shrink-0"><span className="font-medium">{o.id}</span> <span className="text-xs text-muted">{o.product_id} · {o.quantity_units.toLocaleString()} u</span></div>
                    <div className="relative h-5 flex-1 rounded bg-surface">
                      <div className="absolute inset-y-0.5 rounded bg-forest-700/80" style={{ left: `${(o.release_hour / H) * 100}%`, width: `${((o.due_hour - o.release_hour) / H) * 100}%` }} />
                      <div className="absolute inset-y-0 w-0.5 bg-energy-500" style={{ left: `${(o.due_hour / H) * 100}%` }} title={`due h${o.due_hour}`} />
                    </div>
                    <div className="num w-24 text-right text-xs text-muted">h{o.release_hour}–h{o.due_hour}</div>
                    {o.priority === "HIGH" ? <Badge tone="orange">HIGH</Badge> : <span className="w-[46px]" />}
                  </div>))}
              </div>
            </div>
          )}

          {tab === "Materials" && (
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <SectionTitle title="Inventory" />
                <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-2">Material</th><th>Kind</th><th className="text-right">Stock kg</th><th className="text-right">JOD/kg</th></tr></thead>
                  <tbody>{ds.materials.map((m) => (<tr key={m.id} className="border-t border-line/70"><td className="py-2"><b>{m.id}</b> <span className="text-xs text-muted">{m.name}</span></td><td><Badge>{m.kind}</Badge></td><td className="num text-right">{fmt(m.initial_stock_kg, 0)}</td><td className="num text-right">{m.cost_jod_per_kg.toFixed(2)}</td></tr>))}</tbody></table>
              </div>
              <div>
                <SectionTitle title="Scheduled deliveries" sub="Material is consumed at forming start; jobs exceeding stock must wait for the delivery." />
                <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-2">Material</th><th className="text-right">Arrival</th><th className="text-right">Quantity kg</th></tr></thead>
                  <tbody>{ds.deliveries.map((d, i) => (<tr key={i} className="border-t border-line/70"><td className="py-2 font-medium">{d.material_id}</td><td className="num text-right">h{d.arrival_hour}</td><td className="num text-right">{fmt(d.quantity_kg, 0)}</td></tr>))}</tbody></table>
              </div>
            </div>
          )}

          {tab === "Tariff" && (
            <div>
              <SectionTitle title="Time-of-use electricity tariff (JOD/kWh), daily" sub={ds.info.tariff_notice} />
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={ds.derived.tariff_by_hour.slice(0, 24)} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="#e2e7e3" />
                  <XAxis dataKey="hour" tick={{ fontSize: 11, fill: "#5d6b64" }} tickLine={false} unit="h" />
                  <YAxis tick={{ fontSize: 11, fill: "#5d6b64" }} tickLine={false} axisLine={false} width={44} />
                  <Tooltip formatter={(v: number) => [`${v} JOD/kWh`, "price"]} labelFormatter={(h) => `${h}:00–${Number(h) + 1}:00`} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
                  <Bar dataKey="price" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {ds.derived.tariff_by_hour.slice(0, 24).map((t) => <Cell key={t.hour} fill={t.band === "SHOULDER" ? "#b9b29a" : BAND_COLORS[t.band]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <div className="mt-2 flex gap-4 text-xs text-muted">
                {ds.tariff.map((t, i) => <span key={i}>{BAND_LABEL[t.band]} {t.start_hour}:00–{t.end_hour}:00 · <b className="text-ink">{t.price_jod_per_kwh}</b></span>)}
              </div>
            </div>
          )}

          {tab === "Maintenance & shifts" && (
            <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-muted"><th className="py-2">Machine</th><th>Kind</th><th className="text-right">From</th><th className="text-right">To</th><th className="pl-4">Description</th></tr></thead>
              <tbody>{ds.downtimes.map((d, i) => (<tr key={i} className="border-t border-line/70"><td className="py-2 font-medium">{d.machine_id}</td><td><Badge tone={d.kind === "MAINTENANCE" ? "orange" : "gray"}>{d.kind}</Badge></td><td className="num text-right">h{d.start_hour}</td><td className="num text-right">h{d.end_hour}</td><td className="pl-4 text-muted">{d.description}</td></tr>))}</tbody></table>
          )}

          {tab === "Changeovers" && (
            <div>
              <SectionTitle title="Sequence-dependent changeovers (minutes / purge kg)" sub="Rows = from, columns = to. Dark→light colour changes need long purges; same mould colour changes are quick." />
              <div className="overflow-x-auto">
                <table className="text-xs">
                  <thead><tr><th className="p-1.5 text-left text-muted">from \ to</th>{ds.products.map((p) => <th key={p.id} className="p-1.5 font-medium text-muted">{p.id}</th>)}</tr></thead>
                  <tbody>{ds.products.map((a) => (
                    <tr key={a.id}><td className="p-1.5 font-medium">{a.id}</td>
                      {ds.products.map((b) => {
                        const c = ds.changeovers.find((x) => x.from_product_id === a.id && x.to_product_id === b.id);
                        const m = c?.minutes ?? 0;
                        return <td key={b.id} className="num p-1.5 text-center" style={{ background: a.id === b.id ? "#f5f6f2" : `rgba(242,140,40,${Math.min(0.55, m / 220)})` }}>
                          {a.id === b.id ? "·" : <>{m}<span className="text-muted">/{c?.purge_kg}</span></>}</td>;
                      })}</tr>))}</tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
