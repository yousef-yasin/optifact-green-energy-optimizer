import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Play, RotateCcw } from "lucide-react";
import { data } from "../data/service";
import { Lifecycle, Pipeline } from "../components/Pipeline";
import { PRESETS } from "../data/presets";
import type { Plan, ScenarioConfig, Weights } from "../data/types";
import { useAsync } from "../lib/hooks";
import { useSettings, useToast } from "../lib/settings";
import { SERIES } from "../lib/colors";
import { fmt, relTime, signedPct } from "../lib/format";
import { BandLegend, Legend, LoadProfile } from "../components/charts";
import { Gantt } from "../components/Gantt";
import { CompareTable, Explanation, ValidationList } from "../components/PlanViews";
import { SavedResult, SolverEvidence, Tradeoffs } from "../components/ResultEvidence";
import { increasedTradeoffs } from "../../lib/resultPresentation";
import { notifyPlansChanged } from "../components/Shell";
import { Badge, Button, ErrorState, Field, MockTag, PageHeader, Panel, Segmented, Slider, StatusBadge, Toggle, NumberInput, cx, inputCls } from "../components/ui";

const W_LABEL: Record<keyof Weights, string> = { cost: "Electricity cost", energy: "Energy (kWh)", waste: "Material waste", peak: "Peak demand" };

export default function Optimization() {
  const { settings } = useSettings();
  const toast = useToast();
  const [cfg, setCfg] = useState<ScenarioConfig>({ ...PRESETS[0], weights: settings.defaultWeights, timeLimitS: settings.timeLimitS, workers: settings.workers });
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState(-1);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<Plan | null>(null);
  const [view, setView] = useState<"summary" | "schedule">("summary");
  const history = useAsync(() => data.listPlans(), [result?.id]);
  const [opening, setOpening] = useState<string | null>(null);

  const wsum = cfg.weights.cost + cfg.weights.energy + cfg.weights.waste + cfg.weights.peak || 1;
  const setW = (k: keyof Weights, v: number) => setCfg((c) => ({ ...c, weights: { ...c.weights, [k]: v } }));

  async function run() {
    setRunning(true); setRunError(null); setResult(null); setStep(0);
    try {
      const p = await data.runOptimization({ ...cfg, name: cfg.name.trim() || "Custom scenario" }, settings.reviewer, setStep);
      setResult(p); setView("summary");
      notifyPlansChanged();
      toast(p.status === "INVALID" ? "bad" : "good", p.status === "INVALID" ? `${p.id} failed validation — not routed for approval.` : `${p.id} is ready and awaiting approval.`);
    } catch (e) { setRunError((e as Error).message); }
    finally { setRunning(false); }
  }

  async function open(id: string) {
    setOpening(id);
    try { setResult(await data.getPlan(id)); setView("summary"); setRunError(null); window.scrollTo({ top: 0, behavior: "smooth" }); }
    catch (e) { toast("bad", (e as Error).message); }
    finally { setOpening(null); }
  }

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Optimization workspace" title="Plan a greener production schedule"
        description="Weight the objectives, shape the scenario, and let the agent pipeline search for a schedule. Every plan is validated independently and must be approved by a person before release."
        actions={<MockTag>Demo solver in browser</MockTag>} />

      <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
        {/* configuration */}
        <Panel index="01" title="Scenario" subtitle="Objective weights and operating assumptions" className="self-start xl:sticky xl:top-20">
          <div className="space-y-5">
            <div>
              <div className="mb-2 text-xs font-medium text-soft">Presets</div>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button key={p.name} onClick={() => setCfg({ ...p })} disabled={running}
                    className={cx("rounded-full border px-3 py-1 text-xs transition", cfg.name === p.name ? "border-lime/40 bg-lime/10 text-lime" : "border-line-strong text-muted hover:border-faint hover:text-soft")}>
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
            <Field label="Scenario name" htmlFor="sc-name">
              <input id="sc-name" className={inputCls} value={cfg.name} maxLength={60} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} disabled={running} />
            </Field>
            <div className="space-y-4 rounded-xl border border-line bg-base/50 p-4">
              <div className="flex items-center justify-between text-xs"><span className="font-medium text-soft">Objective weights</span><span className="text-faint">normalized</span></div>
              {(Object.keys(W_LABEL) as (keyof Weights)[]).map((k) => (
                <Slider key={k} label={W_LABEL[k]} value={cfg.weights[k]} onChange={(v) => setW(k, v)} display={`${Math.round((cfg.weights[k] / wsum) * 100)}%`} />
              ))}
            </div>
            <Slider label="Demand multiplier" value={cfg.demandMultiplier} min={0.8} max={1.3} step={0.05} onChange={(v) => setCfg({ ...cfg, demandMultiplier: v })} display={`×${cfg.demandMultiplier.toFixed(2)}`} />
            <Slider label="Deadline shift" value={cfg.deadlineShiftH} min={-8} max={12} step={1} onChange={(v) => setCfg({ ...cfg, deadlineShiftH: v })} display={`${cfg.deadlineShiftH > 0 ? "+" : ""}${cfg.deadlineShiftH} h`} />
            <Toggle label="Enforce material availability" description="Fail validation if resin stock and deliveries can’t cover the plan" checked={cfg.enforceMaterials} onChange={(v) => setCfg({ ...cfg, enforceMaterials: v })} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Time limit (s)" htmlFor="tl"><NumberInput id="tl" min={5} max={300} value={cfg.timeLimitS} onChange={(v) => setCfg({ ...cfg, timeLimitS: v })} aria-describedby="solver-note" /></Field>
              <Field label="Solver workers" htmlFor="wk"><NumberInput id="wk" min={1} max={16} value={cfg.workers} onChange={(v) => setCfg({ ...cfg, workers: v })} aria-describedby="solver-note" /></Field>
            </div>
            <p id="solver-note" className="-mt-2 text-xs text-faint">Passed to the CP-SAT solver once the API is connected. The in-browser demo solver records them but is not bound by them.</p>
            <div className="flex gap-2 pt-1">
              <Button variant="primary" className="flex-1" onClick={run} loading={running} icon={<Play className="h-4 w-4" />}>{running ? "Optimizing…" : "Run optimization"}</Button>
              <Button variant="ghost" onClick={() => setCfg({ ...PRESETS[0], weights: settings.defaultWeights })} disabled={running} aria-label="Reset scenario"><RotateCcw className="h-4 w-4" /></Button>
            </div>
          </div>
        </Panel>

        {/* results */}
        <div className="min-w-0 space-y-5">
          {running || (runError && !result) ? (
            <Panel index="02" instrument title="Agent pipeline" subtitle="Eight agents run in sequence; the plan only proceeds if every stage succeeds" actions={<MockTag>Simulated run</MockTag>}>
              {runError ? <div className="space-y-4"><Pipeline step={1} failed /><ErrorState message={runError} onRetry={run} /></div> : <Pipeline step={step} />}
            </Panel>
          ) : result ? (
            <>
              <Panel instrument>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="mb-3 overflow-x-auto"><Lifecycle status={result.status} /></div>
                    <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-soft">{result.id}</span><StatusBadge status={result.status} /><Badge>v{result.version}</Badge></div>
                    <h2 className="mt-1.5 text-lg font-semibold">{result.scenario.name}</h2>
                    <p className="mt-0.5 text-xs text-muted">{result.solver.engine} · {result.solver.status} · {result.solver.wallTimeS.toFixed(1)} s</p>
                  </div>
                  <div className="flex flex-wrap gap-6">
                    {[
                      { l: "Cost", v: result.baseline.kpis.costJod - result.optimized.kpis.costJod, u: "JOD lower (simulated)" },
                      { l: "Energy", v: result.baseline.kpis.totalKwh - result.optimized.kpis.totalKwh, u: "kWh less (simulated)" },
                      { l: "Waste", v: result.baseline.kpis.wasteKg - result.optimized.kpis.wasteKg, u: "kg less (simulated)" },
                    ].map((x) => (
                      <div key={x.l}><div className="text-[11px] text-faint">{x.l}</div><div className={cx("num text-2xl font-semibold", x.v >= 0 ? "text-lime" : "text-amber")}>{fmt(x.v)}</div><div className="text-[11px] text-muted">{x.u}</div></div>
                    ))}
                  </div>
                </div>
                <div className="mt-4 space-y-4">
                  <SolverEvidence solver={{ status: result.solver.status, objective_value: null, best_bound: null, gap_pct: null, num_branches: null }} />
                  <Tradeoffs rows={increasedTradeoffs(
                    { hourlyDemandKw: result.baseline.kpis.maxDemandKw, makespanHours: result.baseline.kpis.makespanH },
                    { hourlyDemandKw: result.optimized.kpis.maxDemandKw, makespanHours: result.optimized.kpis.makespanH },
                  )} />
                </div>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <Segmented label="Result view" value={view} onChange={setView} options={[{ value: "summary", label: "Summary" }, { value: "schedule", label: "Schedule" }]} />
                  {result.status === "PENDING_APPROVAL" ? (
                    <Link to={`/approvals?plan=${result.id}`}><Button variant="primary" size="sm" icon={<ChevronRight className="h-4 w-4" />}>Review in Approvals</Button></Link>
                  ) : result.status === "INVALID" ? (
                    <span className="text-xs text-bad">Failed validation — adjust the scenario and run again.</span>
                  ) : <StatusBadge status={result.status} />}
                </div>
              </Panel>
              {view === "summary" ? (
                <>
                  <Panel title="Load profile · 72 h" actions={<BandLegend />}>
                    <div className="mb-3"><Legend items={[{ label: "Optimized", color: SERIES.optimized }, { label: "Baseline", color: SERIES.baseline, dashed: true }]} /></div>
                    <LoadProfile baseline={result.baseline.hourly} optimized={result.optimized.hourly} height={260} />
                  </Panel>
                  <div className="grid gap-5 2xl:grid-cols-2">
                    <Panel title="Baseline vs optimized"><CompareTable plan={result} /></Panel>
                    <div className="space-y-5">
                      <Panel title="Why this plan"><Explanation plan={result} /></Panel>
                      <Panel title="Validation"><ValidationList plan={result} /></Panel>
                    </div>
                  </div>
                </>
              ) : (
                <Panel title="Optimized schedule" subtitle="Hover or focus an operation for details"><Gantt ops={result.optimized.ops} changeovers={result.optimized.changeovers} /></Panel>
              )}
            </>
          ) : (
            <Panel index="02" title="Agent pipeline" subtitle="No run in this session yet — pick a preset or tune the weights, then run the optimization. You can also open any previous scenario below.">
              <Pipeline step={-1} />
            </Panel>
          )}

          <SavedResult />
          <Panel index="03" title="Scenario history" subtitle="All plans generated for this plant" pad={false}>
            {history.error ? <div className="p-5"><ErrorState message={history.error} onRetry={history.reload} /></div> : !history.data ? (
              <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
                    <th className="px-5 py-2 font-medium">Plan</th><th className="py-2 font-medium">Scenario</th><th className="py-2 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Cost</th><th className="py-2 text-right font-medium">Peak kWh</th><th className="py-2 text-right font-medium">Waste</th><th className="px-5 py-2" />
                  </tr></thead>
                  <tbody>
                    {history.data.map((h) => (
                      <tr key={h.id} className={cx("border-b border-line/60 last:border-0 transition-colors hover:bg-white/[.02]", result?.id === h.id && "bg-lime/[.03]")}>
                        <td className="px-5 py-3"><div className="font-mono text-soft">{h.id}</div><div className="text-[11px] text-faint">{relTime(h.createdAt)}</div></td>
                        <td className="py-3 text-ink">{h.scenario.name}</td>
                        <td className="py-3"><StatusBadge status={h.status} /></td>
                        <td className="num py-3 text-right font-mono text-soft">{signedPct(-h.savingsPct)}</td>
                        <td className="num py-3 text-right font-mono text-soft">{signedPct(h.peakDeltaPct)}</td>
                        <td className="num py-3 text-right font-mono text-soft">{signedPct(h.wasteDeltaPct)}</td>
                        <td className="px-5 py-3 text-right"><Button size="sm" variant="ghost" loading={opening === h.id} onClick={() => open(h.id)}>Open</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
