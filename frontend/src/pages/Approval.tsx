import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Pencil, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";
import { useActivePlan, useDataset } from "../lib/hooks";
import { useMission } from "../lib/mission";
import { clock, fmt, when } from "../lib/format";
import Gantt from "../components/Gantt";
import { ComparisonTable, ValidationList } from "./Results";
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, SectionTitle, StatusBadge } from "../components/ui";

type Edit = { machine_id: string; start_hour: number };

export default function Approval() {
  const [version, setVersion] = useState(0);
  const { mission, detail, error } = useActivePlan(version);
  const { dataset } = useDataset();
  const { reviewer, setReviewer, refresh } = useMission();
  const [comment, setComment] = useState("");
  const [mode, setMode] = useState<"review" | "modify">("review");
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string; failed?: { name: string; violations: string[] }[] } | null>(null);

  const opts = useMemo(() => {
    const m: Record<string, { machine_id: string; hours: number }[]> = {};
    dataset?.derived.operations.forEach((o) => { m[o.op_id] = o.options; });
    return m;
  }, [dataset]);

  if (error) return <ErrorBox error={error} />;
  if (!mission) return <Empty title="No mission selected" />;
  if (!detail || !dataset) return <Empty title="Nothing to approve">This mission has no validated plan. {mission.error}</Empty>;
  const { plan, decisions } = detail;
  const sm = dataset.info.slot_minutes;
  const pending = plan.status === "PENDING_APPROVAL";
  const name = reviewer.trim();

  const submit = async (action: "APPROVE" | "REJECT" | "MODIFY") => {
    setBusy(true); setMsg(null);
    try {
      const mods = Object.entries(edits).map(([op_id, e]) => ({ op_id, machine_id: e.machine_id, start_hour: e.start_hour }));
      const res = await api.decide(plan.id, { action, reviewer: name, comment, modifications: action === "MODIFY" ? mods : undefined });
      if (action === "MODIFY") {
        const ok = res.validation_passed as boolean;
        setMsg({ tone: ok ? "ok" : "err", text: ok ? `Modified plan ${res.new_plan_id} passed independent revalidation and now awaits approval.`
          : `Modified plan ${res.new_plan_id} FAILED revalidation and cannot be approved. The previous plan remains pending.`,
          failed: (res.failed_checks as { name: string; violations: string[] }[]) ?? [] });
        if (ok) { setEdits({}); setMode("review"); }
      } else {
        setMsg({ tone: "ok", text: action === "APPROVE" ? "Plan APPROVED. Execution is now unlocked." : "Plan REJECTED and recorded." });
      }
      setComment("");
      setVersion((v) => v + 1);
      await refresh();
    } catch (e) { setMsg({ tone: "err", text: (e as Error).message }); } finally { setBusy(false); }
  };

  const ops = [...plan.schedule.operations].sort((a, b) => a.op_id.localeCompare(b.op_id));

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Human Approval Center" title="Review, then decide"
        sub="OPTIFACT never executes a plan on its own. Approve, modify (which triggers independent revalidation) or reject. Every decision is persisted in the audit trail."
        right={<StatusBadge status={plan.status} />} />

      {msg && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${msg.tone === "ok" ? "border-forest-100 bg-forest-50 text-forest-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          {msg.text}
          {msg.failed && msg.failed.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{msg.failed.map((f) => <li key={f.name}><b>{f.name}</b>: {f.violations.slice(0, 3).join("; ")}</li>)}</ul>}
        </div>)}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <SectionTitle title={`Plan ${plan.id} · v${plan.version} (${plan.kind.toLowerCase()})`}
              sub={plan.solver ? `CP-SAT ${plan.solver.status} · gap ${plan.solver.gap_pct}% · ${plan.solver.wall_time_s}s` : undefined}
              right={<div className="flex gap-2">
                <Badge tone={plan.validation.passed ? "green" : "red"}>{plan.validation.summary}</Badge></div>} />
            <p className="text-sm leading-relaxed">{plan.explanation?.text}</p>
          </Card>
          <Card>
            <SectionTitle title="Schedule under review" sub={mode === "modify" ? "Click a bar to edit that operation below." : undefined} />
            <Gantt plan={plan} dataset={dataset} highlight={selected} onSelect={(id) => { if (mode === "modify") setSelected(id); }} />
          </Card>
          {mode === "modify" && (
            <Card>
              <SectionTitle title="Modify operations" sub="Change machine and/or start hour. The modified plan is re-derived (changeovers, energy, cost) and re-validated against every hard constraint." />
              <div className="max-h-[420px] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white"><tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="py-2">Operation</th><th>Machine</th><th>Start (h from horizon start)</th><th>Current</th></tr></thead>
                  <tbody>
                    {ops.map((o) => {
                      const e = edits[o.op_id];
                      const changed = !!e;
                      return (
                        <tr key={o.op_id} className={`border-b border-line/60 ${selected === o.op_id ? "bg-energy-50" : changed ? "bg-forest-50" : ""}`} onClick={() => setSelected(o.op_id)}>
                          <td className="py-1.5 font-medium">{o.op_id} <span className="text-xs text-muted">{o.product_id}</span></td>
                          <td><select className="rounded border border-line px-1.5 py-1 text-xs" value={e?.machine_id ?? o.machine_id}
                            onChange={(ev) => setEdits({ ...edits, [o.op_id]: { machine_id: ev.target.value, start_hour: e?.start_hour ?? (o.start * sm) / 60 } })}>
                            {(opts[o.op_id] ?? []).map((x) => <option key={x.machine_id} value={x.machine_id}>{x.machine_id} ({fmt(x.hours, 2)} h)</option>)}</select></td>
                          <td><input type="number" step={0.25} min={0} className="num w-24 rounded border border-line px-1.5 py-1 text-xs" value={e?.start_hour ?? (o.start * sm) / 60}
                            onChange={(ev) => setEdits({ ...edits, [o.op_id]: { machine_id: e?.machine_id ?? o.machine_id, start_hour: Number(ev.target.value) } })} /></td>
                          <td className="text-xs text-muted">{o.machine_id} · {clock(dataset.info.horizon_start, o.start, sm)}</td>
                        </tr>);
                    })}
                  </tbody>
                </table>
              </div>
            </Card>)}
          {plan.explanation?.comparison && <Card><SectionTitle title="Impact versus baseline" /><ComparisonTable cmp={plan.explanation.comparison} /></Card>}
        </div>

        <div className="space-y-6">
          <Card className="space-y-3">
            <SectionTitle title="Your decision" right={<ShieldCheck size={18} className="text-forest-600" />} />
            <label className="block text-sm"><span className="font-medium">Reviewer name *</span>
              <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="e.g. Plant manager" className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
            <label className="block text-sm"><span className="font-medium">Comment</span>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="Required for rejection" className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
            {!pending && plan.status !== "INVALID" && <div className="rounded-lg bg-surface p-3 text-xs text-muted">This plan is <b>{plan.status}</b>; no further decision is possible on it.{plan.status === "APPROVED" && <> Continue to <Link className="font-semibold text-forest-700 underline" to="/execution">Execution</Link>.</>}</div>}
            {mode === "review" ? (
              <div className="grid gap-2">
                <Button onClick={() => submit("APPROVE")} disabled={!pending || !name || busy || !plan.validation.passed}><Check size={16} />Approve plan</Button>
                <Button variant="secondary" onClick={() => { setMode("modify"); setMsg(null); }} disabled={!(pending || plan.status === "INVALID") || busy}><Pencil size={16} />Modify plan</Button>
                <Button variant="danger" onClick={() => submit("REJECT")} disabled={!pending || !name || !comment.trim() || busy}><X size={16} />Reject plan</Button>
                {!name && pending && <p className="text-[11px] text-energy-600">Enter your name to make an auditable decision.</p>}
              </div>
            ) : (
              <div className="grid gap-2">
                <div className="text-xs text-muted">{Object.keys(edits).length} operation(s) edited</div>
                <Button variant="energy" onClick={() => submit("MODIFY")} disabled={!name || !Object.keys(edits).length || busy}>Submit modification for revalidation</Button>
                <Button variant="secondary" onClick={() => { setMode("review"); setEdits({}); }}>Cancel</Button>
              </div>)}
          </Card>
          <ValidationList plan={plan} />
          <Card>
            <SectionTitle title="Decision history" />
            {decisions.length === 0 && <p className="text-sm text-muted">No decisions yet.</p>}
            <ol className="space-y-3">
              {decisions.map((d) => (
                <li key={d.id} className="border-l-2 border-forest-300 pl-3 text-sm">
                  <div className="flex items-center gap-2"><Badge tone={d.action === "APPROVE" ? "green" : d.action === "REJECT" ? "red" : "orange"}>{d.action}</Badge><b>{d.reviewer}</b></div>
                  <div className="text-xs text-muted">{when(d.created_at)} · {d.outcome}</div>
                  {d.comment && <div className="mt-0.5 text-xs italic">“{d.comment}”</div>}
                </li>))}
            </ol>
            {mission.plans.length > 1 && (
              <div className="mt-4 border-t border-line pt-3 text-xs">
                <div className="mb-1 font-semibold text-muted">Plan versions</div>
                {mission.plans.map((p) => <div key={p.id} className="flex justify-between py-0.5"><span>v{p.version} {p.kind.toLowerCase()} · {p.id}</span><StatusBadge status={p.status} /></div>)}
              </div>)}
          </Card>
        </div>
      </div>
    </div>
  );
}
