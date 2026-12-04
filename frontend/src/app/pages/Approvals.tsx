import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, ClipboardCheck, PencilLine, Rocket, X } from "lucide-react";
import { data } from "../data/service";
import { MACHINES, ROUTINGS } from "../data/mock/dataset";
import type { DecisionAction, Plan, PlanSummary } from "../data/types";
import { useAsync } from "../lib/hooks";
import { useSettings, useToast } from "../lib/settings";
import { SERIES } from "../lib/colors";
import { dateTime, fmt, hourLabel, relTime } from "../lib/format";
import { BandLegend, Legend, LoadProfile } from "../components/charts";
import { Gantt } from "../components/Gantt";
import { CompareTable, Explanation, ValidationList } from "../components/PlanViews";
import { Lifecycle } from "../components/Pipeline";
import { notifyPlansChanged } from "../components/Shell";
import { Badge, Button, EmptyState, ErrorState, Field, PageHeader, Panel, Segmented, StatusBadge, NumberInput, cx, inputCls } from "../components/ui";

type Filter = "pending" | "decided" | "all";

function DecisionPanel({ plan, onDone }: { plan: Plan; onDone: (p: Plan) => void }) {
  const { settings } = useSettings();
  const toast = useToast();
  const [reviewer, setReviewer] = useState(settings.reviewer);
  const [comment, setComment] = useState("");
  const [mode, setMode] = useState<DecisionAction | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const forming = plan.optimized.ops.filter((o) => o.stage === "FORMING");
  const [opId, setOpId] = useState(forming[0]?.opId ?? "");
  const op = plan.optimized.ops.find((o) => o.opId === opId);
  const [machineId, setMachineId] = useState(op?.machineId ?? "");
  const [start, setStart] = useState(op?.start ?? 0);
  useEffect(() => { if (op) { setMachineId(op.machineId); setStart(op.start); } }, [opId]); // eslint-disable-line react-hooks/exhaustive-deps

  const savingPct = ((plan.baseline.kpis.costJod - plan.optimized.kpis.costJod) / plan.baseline.kpis.costJod) * 100;
  const dual = savingPct > settings.dualApprovalAbovePct;

  async function submit(action: DecisionAction) {
    setErr(null);
    if (!reviewer.trim()) return setErr("Enter the reviewer name.");
    if (action === "REJECT" && !comment.trim()) return setErr("Explain why the plan is rejected.");
    if (action === "APPROVE" && settings.requireCommentOnApprove && !comment.trim()) return setErr("Your workspace requires a comment on approval.");
    setBusy(action);
    try {
      const p = await data.decide(plan.id, {
        action, reviewer, comment,
        modification: action === "MODIFY" ? { opId, machineId: machineId !== op?.machineId ? machineId : undefined, startHour: start !== op?.start ? start : undefined } : undefined,
      });
      toast(action === "REJECT" ? "info" : "good", action === "MODIFY" ? `Created ${p.id} (${p.status === "INVALID" ? "failed validation" : "awaiting approval"}).` : `${plan.id} ${action === "APPROVE" ? "approved" : "rejected"}.`);
      setComment(""); setMode(null);
      notifyPlansChanged();
      onDone(p);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(null); }
  }

  const eligible = op ? ROUTINGS.filter((r) => r.productId === op.productId && !r.machineId.startsWith("PK")).map((r) => r.machineId) : [];

  return (
    <div className="space-y-4">
      {dual && <div className="rounded-lg border border-amber/25 bg-amber/[.06] px-3 py-2 text-xs text-amber">Cost change exceeds {settings.dualApprovalAbovePct}% — workspace policy recommends a second reviewer.</div>}
      <Field label="Reviewer" htmlFor="rev"><input id="rev" className={inputCls} value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></Field>
      <Field label="Comment" htmlFor="cmt" hint={mode === "REJECT" || settings.requireCommentOnApprove ? "Required" : "Optional for approval, required for rejection"}>
        <textarea id="cmt" rows={3} className={cx(inputCls, "h-auto py-2")} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Rationale recorded in the audit trail" />
      </Field>

      {mode === "MODIFY" && op && (
        <div className="space-y-3 rounded-xl border border-line bg-base/60 p-4">
          <div className="text-xs font-medium text-soft">Adjust one forming operation — creates a new plan version that is re-validated</div>
          <Field label="Operation" htmlFor="op">
            <select id="op" className={inputCls} value={opId} onChange={(e) => setOpId(e.target.value)}>
              {forming.map((o) => <option key={o.opId} value={o.opId}>{o.opId} · {o.productId} · {o.machineId} @ {hourLabel(o.start)}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Machine" htmlFor="mm">
              <select id="mm" className={inputCls} value={machineId} onChange={(e) => setMachineId(e.target.value)}>
                {eligible.map((m) => <option key={m} value={m}>{m} · {MACHINES.find((x) => x.id === m)?.technology}</option>)}
              </select>
            </Field>
            <Field label={`Start · ${hourLabel(start)}`} htmlFor="st">
              <NumberInput id="st" min={0} max={71} step={0.25} value={start} onChange={setStart} />
            </Field>
          </div>
        </div>
      )}

      {err && <p className="text-sm text-bad" role="alert">{err}</p>}

      {mode === "MODIFY" ? (
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1" loading={busy === "MODIFY"} onClick={() => submit("MODIFY")} icon={<PencilLine className="h-4 w-4" />}>Create modified version</Button>
          <Button variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Button variant="primary" className="col-span-2 sm:col-span-1" loading={busy === "APPROVE"} disabled={!!busy} onClick={() => submit("APPROVE")} icon={<Check className="h-4 w-4" />}>Approve</Button>
          <Button variant="secondary" disabled={!!busy} onClick={() => setMode("MODIFY")} icon={<PencilLine className="h-4 w-4" />}>Modify</Button>
          <Button variant="danger" loading={busy === "REJECT"} disabled={!!busy} onClick={() => { setMode("REJECT"); submit("REJECT"); }} icon={<X className="h-4 w-4" />}>Reject</Button>
        </div>
      )}
    </div>
  );
}

export default function Approvals() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("pending");
  const [version, setVersion] = useState(0);
  const list = useAsync(() => data.listPlans(), [version]);
  const selId = params.get("plan");
  const plan = useAsync(() => (selId ? data.getPlan(selId) : Promise.resolve(null)), [selId, version]);
  const [view, setView] = useState<"impact" | "schedule">("impact");
  const [releasing, setReleasing] = useState(false);
  const { settings } = useSettings();
  const toast = useToast();

  const filtered = useMemo<PlanSummary[]>(() => (list.data ?? []).filter((p) =>
    filter === "all" ? true : filter === "pending" ? p.status === "PENDING_APPROVAL" : p.status !== "PENDING_APPROVAL"), [list.data, filter]);

  // auto-select first item
  useEffect(() => {
    if (!selId && filtered.length) setParams({ plan: filtered[0].id }, { replace: true });
  }, [selId, filtered, setParams]);

  const select = (id: string) => setParams({ plan: id });
  const p = plan.data;

  async function release() {
    if (!p) return;
    setReleasing(true);
    try { await data.execute(p.id, settings.reviewer); toast("good", `${p.id} released to the shop floor (simulated).`); notifyPlansChanged(); setVersion((v) => v + 1); }
    catch (e) { toast("bad", (e as Error).message); }
    finally { setReleasing(false); }
  }

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Human in the loop" title="Approvals" description="No plan reaches the shop floor without a named reviewer. Approve, reject with a reason, or adjust an operation to create a re-validated version." />
      <div className="grid gap-5 xl:grid-cols-[340px_1fr]">
        <Panel pad={false} className="self-start">
          <div className="border-b border-line p-3">
            <Segmented label="Queue filter" value={filter} onChange={setFilter} size="sm" options={[
              { value: "pending", label: `Pending${list.data ? ` · ${list.data.filter((x) => x.status === "PENDING_APPROVAL").length}` : ""}` },
              { value: "decided", label: "Decided" }, { value: "all", label: "All" }]} />
          </div>
          {list.error ? <div className="p-4"><ErrorState message={list.error} onRetry={list.reload} /></div> : !list.data ? (
            <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16" />)}</div>
          ) : filtered.length === 0 ? (
            <EmptyState icon={<ClipboardCheck className="h-5 w-5" />} title={filter === "pending" ? "Queue is clear" : "Nothing here yet"} body={filter === "pending" ? "Every plan has a decision. New optimization runs will appear here." : undefined} />
          ) : (
            <ul className="max-h-[70vh] space-y-1 overflow-y-auto p-2">
              {filtered.map((x) => (
                <li key={x.id}>
                  <button onClick={() => select(x.id)} aria-current={selId === x.id}
                    className={cx("w-full rounded-xl border px-3.5 py-3 text-left transition", selId === x.id ? "border-lime/30 bg-lime/[.05]" : "border-transparent hover:bg-white/[.03]")}>
                    <div className="flex items-center justify-between gap-2"><span className="font-mono text-xs text-soft">{x.id}</span><StatusBadge status={x.status} /></div>
                    <div className="mt-1 text-sm text-ink">{x.scenario.name}</div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-faint"><span>{x.createdBy} · {relTime(x.createdAt)}</span><span className="num text-lime">−{x.savingsPct.toFixed(1)}% cost</span></div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="min-w-0 space-y-5">
          {plan.error ? <ErrorState message={plan.error} onRetry={plan.reload} /> : !p ? (
            selId || list.loading ? <div className="skeleton h-96 rounded-2xl" /> : <Panel><EmptyState title="Select a plan" body="Choose a plan from the queue to review its impact." /></Panel>
          ) : (
            <>
              <Panel instrument>
                <div className="mb-4 overflow-x-auto border-b border-line pb-4"><Lifecycle status={p.status} /></div>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-soft">{p.id}</span><StatusBadge status={p.status} /><Badge>v{p.version}</Badge></div>
                    <h2 className="mt-1.5 text-[22px] font-semibold tracking-[-0.02em]">{p.scenario.name}</h2>
                    <p className="mt-1 text-xs text-muted">Created by {p.createdBy} · {dateTime(p.createdAt)} · weights cost {p.scenario.weights.cost} / energy {p.scenario.weights.energy} / waste {p.scenario.weights.waste} / peak {p.scenario.weights.peak}</p>
                  </div>
                  <div className="flex gap-6">
                    <div><div className="text-[11px] text-faint">Simulated cost saving</div><div className="num text-[28px] font-semibold tracking-[-0.02em] text-lime">{fmt(p.baseline.kpis.costJod - p.optimized.kpis.costJod)} <span className="text-sm text-muted">JOD</span></div></div>
                    <div><div className="text-[11px] text-faint">Orders on time</div><div className="num text-[28px] font-semibold tracking-[-0.02em]">{p.optimized.kpis.ordersOnTime}<span className="text-sm text-muted">/{p.optimized.kpis.ordersTotal}</span></div></div>
                  </div>
                </div>
              </Panel>

              <div className="grid gap-5 2xl:grid-cols-[1fr_380px]">
                <div className="min-w-0 space-y-5">
                  <Panel index="01" title="Impact" actions={<Segmented size="sm" label="Impact view" value={view} onChange={setView} options={[{ value: "impact", label: "Load & KPIs" }, { value: "schedule", label: "Schedule" }]} />}>
                    {view === "impact" ? (
                      <div className="space-y-5">
                        <div className="flex flex-wrap justify-between gap-3"><Legend items={[{ label: "Proposed", color: SERIES.optimized }, { label: "Baseline", color: SERIES.baseline, dashed: true }]} /><BandLegend /></div>
                        <LoadProfile baseline={p.baseline.hourly} optimized={p.optimized.hourly} height={220} />
                        <CompareTable plan={p} compact />
                      </div>
                    ) : <Gantt ops={p.optimized.ops} changeovers={p.optimized.changeovers} />}
                  </Panel>
                  <Panel index="02" title="Decision explanation"><Explanation plan={p} /></Panel>
                </div>
                <div className="space-y-5">
                  <Panel title={p.status === "PENDING_APPROVAL" ? "Your decision" : "Decision record"}>
                    {p.status === "PENDING_APPROVAL" ? (
                      <DecisionPanel key={p.id} plan={p} onDone={(np) => { setVersion((v) => v + 1); select(np.id); }} />
                    ) : (
                      <div className="space-y-3">
                        {p.decisions.length === 0 ? <p className="text-sm text-muted">{p.status === "INVALID" ? "This plan failed validation and cannot be approved." : "No decision recorded."}</p> : p.decisions.map((d, i) => (
                          <div key={i} className="rounded-xl border border-line bg-base/60 p-3">
                            <div className="flex items-center justify-between text-xs"><Badge tone={d.action === "APPROVE" ? "lime" : d.action === "REJECT" ? "bad" : "info"}>{d.action}</Badge><span className="text-faint">{dateTime(d.at)}</span></div>
                            <p className="mt-2 text-sm text-soft">{d.comment || "No comment"}</p>
                            <p className="mt-1 text-xs text-muted">{d.reviewer} · {d.outcome}</p>
                          </div>
                        ))}
                        {p.status === "APPROVED" && (
                          <Button variant="primary" className="w-full" loading={releasing} onClick={release} icon={<Rocket className="h-4 w-4" />}>Release to shop floor</Button>
                        )}
                        {p.status === "EXECUTED" && p.executedAt && <p className="text-xs text-info">Released {dateTime(p.executedAt)} · simulated dispatch</p>}
                      </div>
                    )}
                  </Panel>
                  <Panel index="03" title="Validation"><ValidationList plan={p} /></Panel>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
