import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Rocket, Zap } from "lucide-react";
import { api, type MissionConfig } from "../lib/api";
import { useMission } from "../lib/mission";
import { Button, Card, ErrorBox, PageHeader, SectionTitle } from "../components/ui";

const PRESETS: { name: string; desc: string; cfg: Partial<MissionConfig> & { weights: MissionConfig["weights"] } }[] = [
  { name: "Balanced green plan", desc: "Cost, kWh and waste equally; moderate peak penalty.", cfg: { weights: { cost: 5, energy: 5, waste: 5, peak: 3 } } },
  { name: "Energy-first (kWh)", desc: "Prioritise using fewer kWh: efficient machines, fewer changeovers.", cfg: { weights: { cost: 1, energy: 10, waste: 4, peak: 1 } } },
  { name: "Tariff-first (JOD)", desc: "Prioritise electricity cost: shift load into off-peak.", cfg: { weights: { cost: 10, energy: 1, waste: 2, peak: 5 } } },
  { name: "Waste-first (kg)", desc: "Minimise scrap and purge material.", cfg: { weights: { cost: 2, energy: 3, waste: 10, peak: 1 } } },
];

const W_LABEL: Record<string, [string, string]> = {
  cost: ["Electricity cost", "JOD at the time-of-use tariff"],
  energy: ["Electricity consumption", "kWh used (machine choice, changeovers)"],
  waste: ["Material waste", "scrap + purge kg valued at resin price"],
  peak: ["Peak-period energy", "kWh drawn during the PEAK band"],
};

export default function Mission() {
  const nav = useNavigate();
  const { refresh, setMissionId, reviewer, setReviewer } = useMission();
  const [cfg, setCfg] = useState<MissionConfig>({
    name: "Balanced green plan", weights: { cost: 5, energy: 5, waste: 5, peak: 3 },
    scenario: { demand_multiplier: 1, deadline_shift_hours: 0, enforce_material_constraints: true }, time_limit_s: 30, workers: 8,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const launch = async () => {
    setBusy(true); setErr(null);
    try {
      const m = await api.createMission({ ...cfg, created_by: reviewer || "planner" });
      setMissionId(m.id);
      await refresh();
      nav("/agents");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const sc = cfg.scenario;
  const setSc = (p: Partial<typeof sc>) => setCfg({ ...cfg, scenario: { ...sc, ...p } });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Green Optimization Mission" title="Define what “green” means for this plan"
        sub="The weights below enter the CP-SAT objective directly. kWh, electricity cost, peak energy and waste are separate terms: a cheaper plan is not assumed to use less energy." />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <SectionTitle title="Presets" />
            <div className="grid gap-3 sm:grid-cols-2">
              {PRESETS.map((p) => {
                const on = JSON.stringify(p.cfg.weights) === JSON.stringify(cfg.weights);
                return (
                  <button key={p.name} onClick={() => setCfg({ ...cfg, name: p.name, weights: p.cfg.weights })}
                    className={`rounded-lg border p-3 text-left transition ${on ? "border-forest-600 bg-forest-50 ring-1 ring-forest-600" : "border-line hover:border-forest-300"}`}>
                    <div className="text-sm font-semibold">{p.name}</div><div className="mt-0.5 text-xs text-muted">{p.desc}</div>
                  </button>);
              })}
            </div>
          </Card>
          <Card>
            <SectionTitle title="Objective weights (0–10)" sub="Each term is converted to fils-equivalent before weighting; see docs/mathematical_formulation.md." />
            <div className="space-y-4">
              {(Object.keys(W_LABEL) as (keyof MissionConfig["weights"])[]).map((k) => (
                <div key={k} className="grid grid-cols-[200px_1fr_40px] items-center gap-4">
                  <div><div className="text-sm font-medium">{W_LABEL[k][0]}</div><div className="text-[11px] text-muted">{W_LABEL[k][1]}</div></div>
                  <input type="range" min={0} max={10} value={cfg.weights[k]} className="accent-[#0f3d2e]"
                    onChange={(e) => setCfg({ ...cfg, weights: { ...cfg.weights, [k]: Number(e.target.value) } })} />
                  <div className="num text-right text-lg font-semibold text-forest-900">{cfg.weights[k]}</div>
                </div>))}
            </div>
          </Card>
          <Card>
            <SectionTitle title="Scenario" sub="Stress the plant honestly: tight deadlines or extra demand may make the problem INFEASIBLE, and OPTIFACT will say so." />
            <div className="grid gap-5 sm:grid-cols-3">
              <label className="text-sm"><span className="font-medium">Demand multiplier</span>
                <input type="number" step={0.05} min={0.1} max={3} value={sc.demand_multiplier} onChange={(e) => setSc({ demand_multiplier: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
              <label className="text-sm"><span className="font-medium">Deadline shift (h)</span>
                <input type="number" step={1} min={-48} max={48} value={sc.deadline_shift_hours} onChange={(e) => setSc({ deadline_shift_hours: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2" />
                <span className="text-[11px] text-muted">negative = customers want it earlier</span></label>
              <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={sc.enforce_material_constraints}
                onChange={(e) => setSc({ enforce_material_constraints: e.target.checked })} className="h-4 w-4 accent-[#0f3d2e]" />Enforce material inventory</label>
            </div>
            <button className="mt-4 text-xs font-medium text-energy-600 hover:underline"
              onClick={() => setCfg({ ...cfg, name: "Stress test: deadlines 26 h earlier", scenario: { ...sc, deadline_shift_hours: -26 } })}>
              Load infeasibility stress test (deadlines 26 h earlier)
            </button>
          </Card>
        </div>
        <Card className="h-fit space-y-4">
          <SectionTitle title="Launch" />
          <label className="block text-sm"><span className="font-medium">Mission name</span>
            <input value={cfg.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
          <label className="block text-sm"><span className="font-medium">Planner (your name)</span>
            <input value={reviewer} placeholder="e.g. Production planner" onChange={(e) => setReviewer(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm"><span className="font-medium">Solver time limit (s)</span>
              <input type="number" min={1} max={600} value={cfg.time_limit_s} onChange={(e) => setCfg({ ...cfg, time_limit_s: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
            <label className="text-sm"><span className="font-medium">Workers</span>
              <input type="number" min={1} max={32} value={cfg.workers} onChange={(e) => setCfg({ ...cfg, workers: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
          </div>
          <div className="rounded-lg bg-surface p-3 text-xs text-muted">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink"><Zap size={13} className="text-energy-500" />What happens next</div>
            Eight agents run in sequence. CP-SAT solves the schedule within the time limit and reports its true status (OPTIMAL / FEASIBLE / INFEASIBLE / UNKNOWN). An independent validator re-checks every constraint. Nothing executes until a human approves.
          </div>
          <ErrorBox error={err} />
          <Button variant="energy" className="w-full py-2.5" onClick={launch} disabled={busy || !cfg.name.trim()}><Rocket size={16} />{busy ? "Starting…" : "Run optimization mission"}</Button>
        </Card>
      </div>
    </div>
  );
}
