import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Play, RotateCcw } from "lucide-react";
import { data } from "../data/service";
import { failureCopy, isMissionRunError, stoppingStage, type PipelineStage } from "../data/pipeline";
import { tr } from "../i18n/core";
import { useT } from "../i18n/I18nProvider";
import { Lifecycle, Pipeline } from "../components/Pipeline";
import { PRESETS } from "../data/presets";
import type { Plan, ScenarioConfig, Weights } from "../data/types";
import { useAsync } from "../lib/hooks";
import { useSettings, useToast } from "../lib/settings";
import { SERIES } from "../lib/colors";
import { fmt, forHorizon, relTime, signedPct } from "../lib/format";
import { BandLegend, Legend, LoadProfile } from "../components/charts";
import { Gantt } from "../components/Gantt";
import { CompareTable, EnglishNote, Explanation, SolverDetails, TradeOffs, ValidationList } from "../components/PlanViews";
import { SavedResult } from "../components/ResultEvidence";
import { notifyPlansChanged } from "../components/Shell";
import { Badge, Button, ErrorState, Field, Ltr, MockTag, PageHeader, Panel, Segmented, Slider, StatusBadge, Toggle, NumberInput, cx, inputCls } from "../components/ui";

const W_LABEL: Record<keyof Weights, string> = { cost: "Electricity cost", energy: "Energy (kWh)", waste: "Material waste", peak: "Peak demand" };

/** Optimization-specific failure: outcome, stopping agent and the backend's own reason. Plain errors (e.g. network) fall back to the same frame. */
function RunFailure({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const mission = isMissionRunError(error) ? error : null;
  const copy = mission ? failureCopy(mission.outcome, mission.solverStatus) : { title: "Optimization run failed", body: "The request did not complete, so no mission result is available." };
  const stop = mission ? stoppingStage(mission.stages) : null;
  const severe = !mission || mission.outcome === "FAILED";
  return (
    <div role="alert" data-outcome={mission?.outcome ?? "ERROR"} className={cx("rounded-2xl border px-5 py-4", severe ? "border-bad/25 bg-bad/[.04]" : "border-amber/25 bg-amber/[.05]")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className={cx("text-sm font-semibold", severe ? "text-bad" : "text-amber")}>{tr(copy.title)}</h3>
        {mission && <Badge tone={severe ? "bad" : "amber"}>{mission.outcome === "UNKNOWN" ? tr("Unknown outcome") : mission.outcome}</Badge>}
        {mission?.solverStatus && <Badge>{tr("Solver: {status}", { status: mission.solverStatus })}</Badge>}
      </div>
      <p className="mt-1.5 text-sm text-soft">{tr(copy.body)}</p>
      <dl className="mt-3 grid gap-1.5 text-xs sm:grid-cols-[auto_1fr] sm:gap-x-4">
        {mission?.missionId && <><dt className="text-faint">{tr("Mission")}</dt><dd className="font-mono text-soft">{mission.missionId}</dd></>}
        {stop && <><dt className="text-faint">{tr(stop.state === "failed" ? "Failed at" : "Stopped at")}</dt><dd className="text-soft">{tr(stop.name)}</dd></>}
        <dt className="text-faint">{tr("Reason from backend")}</dt><dd dir="auto" className="text-muted">{mission ? mission.reason : tr(error.message)}</dd>
      </dl>
      <Button className="mt-4" size="sm" onClick={onRetry} icon={<RotateCcw className="h-3.5 w-3.5" />}>{tr("Run again")}</Button>
    </div>
  );
}

export default function Optimization() {
  useT();
  const { settings } = useSettings();
  const toast = useToast();
  const [cfg, setCfg] = useState<ScenarioConfig>({ ...PRESETS[0], weights: settings.defaultWeights, timeLimitS: settings.timeLimitS, workers: settings.workers });
  const [nameEdited, setNameEdited] = useState(false);
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState(-1);
  const [runError, setRunError] = useState<Error | null>(null);
  const [stages, setStages] = useState<PipelineStage[] | null>(null);
  const [result, setResult] = useState<Plan | null>(null);
  const [view, setView] = useState<"summary" | "schedule">("summary");
  const history = useAsync(() => data.listPlans(), [result?.id]);
  const agents = useAsync(() => data.reference().then((r) => r.agents));
  const [opening, setOpening] = useState<string | null>(null);

  const wsum = cfg.weights.cost + cfg.weights.energy + cfg.weights.waste + cfg.weights.peak || 1;
  const setW = (k: keyof Weights, v: number) => setCfg((c) => ({ ...c, weights: { ...c.weights, [k]: v } }));

  async function run() {
    setRunning(true); setRunError(null); setResult(null); setStep(0); setStages(null);
    try {
      const p = await data.runOptimization({ ...cfg, name: cfg.name.trim() || "Custom scenario" }, settings.reviewer.trim() || "planner", (i, st) => { setStep(i); if (st) setStages(st); });
      setResult(p); setView("summary");
      notifyPlansChanged();
      toast(p.status === "INVALID" ? "bad" : "good", p.status === "INVALID" ? tr("{id} failed validation — not routed for approval.", { id: p.id }) : tr("{id} is ready and awaiting approval.", { id: p.id }));
    } catch (e) { const err = e instanceof Error ? e : new Error(String(e)); if (isMissionRunError(err)) setStages(err.stages); setRunError(err); }
    finally { setRunning(false); }
  }

  async function open(id: string) {
    setOpening(id);
    try { setResult(await data.getPlan(id)); setStages((await data.agentRuns?.(id)) ?? null); setView("summary"); setRunError(null); window.scrollTo({ top: 0, behavior: "smooth" }); }
    catch (e) { toast("bad", (e as Error).message); }
    finally { setOpening(null); }
  }

  return (
    <div className="space-y-5">
      <PageHeader eyebrow={tr("Optimization workspace")} title={tr("Plan a greener production schedule")}
        description={tr("Weight the objectives, shape the scenario, and let the agent pipeline search for a schedule. Every plan is validated independently and must be approved by a person before release.")}
        actions={data.source === "mock" ? <MockTag>Demo solver in browser</MockTag> : undefined} />

      <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
        {/* configuration */}
        <Panel index="01" title={tr("Scenario")} subtitle={tr("Objective weights and operating assumptions")} className="self-start xl:sticky xl:top-20">
          <div className="space-y-5">
            <div>
              <div className="mb-2 text-xs font-medium text-soft">{tr("Presets")}</div>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <button key={p.name} onClick={() => { setCfg({ ...p }); setNameEdited(false); }} disabled={running}
                    className={cx("rounded-full border px-3 py-1 text-xs transition", cfg.name === p.name ? "border-lime/40 bg-lime/10 text-lime" : "border-line-strong text-muted hover:border-faint hover:text-soft")}>
                    {tr(p.name)}
                  </button>
                ))}
              </div>
            </div>
            <Field label={tr("Scenario name")} htmlFor="sc-name">
              <input id="sc-name" className={inputCls} value={nameEdited ? cfg.name : tr(cfg.name) /* a preset keeps its English key until it is renamed */} maxLength={60} onChange={(e) => { setNameEdited(true); setCfg({ ...cfg, name: e.target.value }); }} disabled={running} />
            </Field>
            <div className="space-y-4 rounded-xl border border-line bg-base/50 p-4">
              <div className="flex items-center justify-between text-xs"><span className="font-medium text-soft">{tr("Objective weights")}</span><span className="text-faint">{tr("normalized")}</span></div>
              {(Object.keys(W_LABEL) as (keyof Weights)[]).map((k) => (
                <Slider key={k} label={tr(W_LABEL[k])} value={cfg.weights[k]} onChange={(v) => setW(k, v)} display={`${Math.round((cfg.weights[k] / wsum) * 100)}%`} />
              ))}
            </div>
            <Slider label={tr("Demand multiplier")} value={cfg.demandMultiplier} min={0.8} max={1.3} step={0.05} onChange={(v) => setCfg({ ...cfg, demandMultiplier: v })} display={`×${cfg.demandMultiplier.toFixed(2)}`} />
            <Slider label={tr("Deadline shift")} value={cfg.deadlineShiftH} min={-8} max={12} step={1} onChange={(v) => setCfg({ ...cfg, deadlineShiftH: v })} display={`${cfg.deadlineShiftH > 0 ? "+" : ""}${cfg.deadlineShiftH} h`} />
            <Toggle label={tr("Enforce material availability")} description={tr("Fail validation if resin stock and deliveries can’t cover the plan")} checked={cfg.enforceMaterials} onChange={(v) => setCfg({ ...cfg, enforceMaterials: v })} />
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Time limit (s)")} htmlFor="tl"><NumberInput id="tl" min={5} max={300} value={cfg.timeLimitS} onChange={(v) => setCfg({ ...cfg, timeLimitS: v })} aria-describedby="solver-note" /></Field>
              <Field label={tr("Solver workers")} htmlFor="wk"><NumberInput id="wk" min={1} max={16} value={cfg.workers} onChange={(v) => setCfg({ ...cfg, workers: v })} aria-describedby="solver-note" /></Field>
            </div>
            <p id="solver-note" className="-mt-2 text-xs text-faint">{tr(data.source === "api" ? "Passed to the backend CP-SAT solver with the mission." : "Passed to the CP-SAT solver once the API is connected. The in-browser demo solver records them but is not bound by them.")}</p>
            <div className="flex gap-2 pt-1">
              <Button variant="primary" className="flex-1" onClick={run} loading={running} icon={<Play className="h-4 w-4" />}>{tr(running ? "Optimizing…" : "Run optimization")}</Button>
              <Button variant="ghost" onClick={() => { setCfg({ ...PRESETS[0], weights: settings.defaultWeights }); setNameEdited(false); }} disabled={running} aria-label={tr("Reset scenario")}><RotateCcw className="h-4 w-4" /></Button>
            </div>
          </div>
        </Panel>

        {/* results */}
        <div className="min-w-0 space-y-5">
          {running || (runError && !result) ? (
            <Panel index="02" instrument title={tr("Agent pipeline")} subtitle={tr("Eight agents run in sequence; the plan only proceeds if every stage succeeds")} actions={data.source === "mock" ? <MockTag>Simulated run</MockTag> : undefined}>
              {runError ? <div className="space-y-4"><RunFailure error={runError} onRetry={run} />{stages && <Pipeline step={step} stages={stages} agents={agents.data ?? undefined} unavailable={!!agents.error} />}</div> : <Pipeline step={step} stages={stages} agents={agents.data ?? undefined} unavailable={!!agents.error} />}
            </Panel>
          ) : result ? (
            <>
              <Panel instrument>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="mb-3 overflow-x-auto"><Lifecycle status={result.status} /></div>
                    <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-soft">{result.id}</span><StatusBadge status={result.status} /><Badge>v{result.version}</Badge></div>
                    <h2 className="mt-1.5 text-lg font-semibold">{tr(result.scenario.name)}</h2>
                    <p className="mt-0.5 text-xs text-muted">{result.solver.status === "NOT_RUN" ? tr("Edited by a reviewer — no solver result") : <><Ltr>{result.solver.engine} · {result.solver.status}</Ltr>{result.solver.gapPct != null && ` · ${tr("gap {gap}%", { gap: fmt(result.solver.gapPct, 1) })}`} · <Ltr>{result.solver.wallTimeS.toFixed(1)} s</Ltr>{result.solver.branches != null && <> · <bdi>{tr("{n} branches", { n: fmt(result.solver.branches) })}</bdi></>}</>}</p>
                  </div>
                  <div className="flex flex-wrap gap-6">
                    {[
                      { l: tr("Cost"), v: result.baseline.kpis.costJod - result.optimized.kpis.costJod, u: tr("JOD lower (simulated)") },
                      { l: tr("Energy"), v: result.baseline.kpis.totalKwh - result.optimized.kpis.totalKwh, u: tr("kWh less (simulated)") },
                      { l: tr("Waste"), v: result.baseline.kpis.wasteKg - result.optimized.kpis.wasteKg, u: tr("kg less (simulated)") },
                    ].map((x) => (
                      <div key={x.l}><div className="text-[11px] text-faint">{x.l}</div><div className={cx("num text-2xl font-semibold", x.v >= 0 ? "text-lime" : "text-amber")}>{fmt(x.v)}</div><div className="text-[11px] text-muted">{x.u}</div></div>
                    ))}
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <Segmented label={tr("Result view")} value={view} onChange={setView} options={[{ value: "summary", label: tr("Summary") }, { value: "schedule", label: tr("Schedule") }]} />
                  {result.status === "PENDING_APPROVAL" ? (
                    <Link to={`/approvals?plan=${result.id}`}><Button variant="primary" size="sm" icon={<ChevronRight className="h-4 w-4 rtl:-scale-x-100" />}>{tr("Review in Approvals")}</Button></Link>
                  ) : result.status === "INVALID" ? (
                    <span className="text-xs text-bad">{tr("Failed validation — adjust the scenario and run again.")}</span>
                  ) : <StatusBadge status={result.status} />}
                </div>
              </Panel>
              {stages && view === "summary" && (
                <Panel title={tr("Agent results")} subtitle={tr("What each agent reported in this run")}><EnglishNote /><Pipeline step={stages.length} stages={stages} /></Panel>
              )}
              {view === "summary" ? (
                <>
                  <Panel title={forHorizon(tr("Load profile · 72 h"))} actions={<BandLegend />}>
                    <div className="mb-3"><Legend items={[{ label: tr("Optimized"), color: SERIES.optimized }, { label: tr("Baseline"), color: SERIES.baseline, dashed: true }]} /></div>
                    <LoadProfile baseline={result.baseline.hourly} optimized={result.optimized.hourly} height={260} />
                  </Panel>
                  <div className="grid gap-5 2xl:grid-cols-2">
                    <Panel title={tr("Baseline vs optimized")}><div className="space-y-4"><TradeOffs plan={result} /><CompareTable plan={result} /></div></Panel>
                    <div className="space-y-5">
                      <Panel title={tr("Why this plan")}><Explanation plan={result} /></Panel>
                      <Panel title={tr("Solver result")}><SolverDetails plan={result} /></Panel>
                      <Panel title={tr("Validation")}><ValidationList plan={result} /></Panel>
                    </div>
                  </div>
                </>
              ) : (
                <Panel title={tr("Optimized schedule")} subtitle={tr("Hover or focus an operation for details")}><Gantt schedule={result.optimized} /></Panel>
              )}
            </>
          ) : (
            <Panel index="02" title={tr("Agent pipeline")} subtitle={tr("No run in this session yet — pick a preset or tune the weights, then run the optimization. You can also open any previous scenario below.")}>
              <Pipeline step={-1} agents={agents.data ?? undefined} unavailable={!!agents.error} />
            </Panel>
          )}

          <SavedResult />
          <Panel index="03" title={tr("Scenario history")} subtitle={tr("All plans generated for this plant")} pad={false}>
            {history.error ? <div className="p-5"><ErrorState message={history.error} empty={history.empty} onRetry={history.reload} /></div> : !history.data ? (
              <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-line text-start text-[11px] uppercase tracking-wider text-faint">
                    <th className="px-5 py-2 font-medium">{tr("Plan")}</th><th className="py-2 font-medium">{tr("Scenario")}</th><th className="py-2 font-medium">{tr("Status")}</th>
                    <th className="py-2 pe-4 text-end font-medium">{tr("Cost")}</th><th className="whitespace-nowrap py-2 pe-4 text-end font-medium">{tr("Peak kWh")}</th><th className="py-2 text-end font-medium">{tr("Waste")}</th><th className="px-5 py-2" />
                  </tr></thead>
                  <tbody>
                    {history.data.map((h) => (
                      <tr key={h.id} className={cx("border-b border-line/60 last:border-0 transition-colors hover:bg-white/[.02]", result?.id === h.id && "bg-lime/[.03]")}>
                        <td className="px-5 py-3"><div className="font-mono text-soft">{h.id}</div><div className="text-[11px] text-faint">{relTime(h.createdAt)}</div></td>
                        <td className="py-3 pe-3 text-ink"><bdi>{tr(h.scenario.name)}</bdi></td>
                        <td className="py-3"><StatusBadge status={h.status} /></td>
                        <td className="num py-3 pe-4 text-end font-mono text-soft">{signedPct(-h.savingsPct)}</td>
                        <td className="num py-3 pe-4 text-end font-mono text-soft">{signedPct(h.peakDeltaPct)}</td>
                        <td className="num py-3 text-end font-mono text-soft">{signedPct(h.wasteDeltaPct)}</td>
                        <td className="px-5 py-3 text-end"><Button size="sm" variant="ghost" loading={opening === h.id} onClick={() => open(h.id)}>{tr("Open")}</Button></td>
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
