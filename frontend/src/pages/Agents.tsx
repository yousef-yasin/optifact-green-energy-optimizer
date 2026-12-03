import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight, Wrench } from "lucide-react";
import { api } from "../lib/api";
import { useMission, usePoll } from "../lib/mission";
import { Button, Card, Empty, ErrorBox, Json, PageHeader, StatusBadge } from "../components/ui";

export default function Agents() {
  const { missionId, refresh } = useMission();
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const { data, error } = usePoll(missionId ? () => api.trace(missionId) : null, [missionId], 1200);
  if (!missionId) return <Empty title="No mission selected">Launch a Green Optimization Mission first.</Empty>;
  if (error) return <ErrorBox error={error} />;
  if (!data) return <div className="text-sm text-muted">Loading trace…</div>;
  const m = data.mission;
  const running = m.status === "RUNNING" || m.status === "CREATED";
  const firstRuns = data.runs.filter((r) => r.seq <= data.pipeline.length);
  const later = data.runs.filter((r) => r.seq > data.pipeline.length);
  const pipelineRows = data.pipeline.map((name) => firstRuns.find((r) => r.agent === name) ?? null);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="AI Agent Control Center" title={m.name}
        sub={<>Mission {m.id} · every agent run and tool call below is read from the persisted execution trace (SQLite), not animated.</>}
        right={<div className="flex items-center gap-2"><StatusBadge status={m.status} />
          {!running && <Link to={m.status === "AWAITING_APPROVAL" ? "/approval" : "/results"} onClick={() => void refresh()}><Button>{m.status === "AWAITING_APPROVAL" ? "Review plan" : "Open results"}</Button></Link>}</div>} />
      {m.error && m.status !== "AWAITING_APPROVAL" && (
        <div className="rounded-lg border border-energy-100 bg-energy-50 px-4 py-3 text-sm text-energy-600 whitespace-pre-wrap">{m.error}</div>)}

      <div className="relative space-y-3">
        {pipelineRows.map((r, i) => {
          const name = data.pipeline[i];
          const isOpen = r ? open[r.id] : false;
          const status = r?.status ?? (running ? "PENDING" : "SKIPPED");
          return (
            <Card key={name} pad={false} className={status === "RUNNING" ? "ring-2 ring-energy-400" : ""}>
              <button className="flex w-full items-start gap-4 p-4 text-left" disabled={!r} onClick={() => r && setOpen({ ...open, [r.id]: !isOpen })}>
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${status === "COMPLETED" ? "bg-forest-900 text-white" : status === "RUNNING" ? "bg-energy-500 text-white" : status === "PENDING" || status === "SKIPPED" ? "bg-surface text-muted" : status === "WARNING" ? "bg-energy-100 text-energy-600" : "bg-red-100 text-red-700"}`}>{i + 1}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-forest-950">{name}</span><StatusBadge status={status} />
                    {r?.duration_ms != null && <span className="num text-xs text-muted">{(r.duration_ms / 1000).toFixed(2)} s</span>}
                    {r && <span className="flex items-center gap-1 text-xs text-muted"><Wrench size={12} />{r.tool_calls.length} tool call(s)</span>}
                  </div>
                  <div className="mt-1 text-sm text-muted">{r?.summary ?? (status === "SKIPPED" ? "Not executed: the workflow stopped before this agent." : "Waiting…")}</div>
                </div>
                {r && (isOpen ? <ChevronDown size={18} className="text-muted" /> : <ChevronRight size={18} className="text-muted" />)}
              </button>
              {r && isOpen && (
                <div className="space-y-3 border-t border-line bg-surface/60 p-4">
                  <div className="text-xs text-muted">{r.role}</div>
                  {r.tool_calls.map((c) => (
                    <div key={c.seq} className="rounded-lg border border-line bg-white p-3">
                      <div className="mb-2 flex items-center gap-2 text-sm">
                        <span className="font-mono text-[12px] font-semibold text-forest-800">{c.tool}()</span>
                        <StatusBadge status={c.status === "OK" ? "COMPLETED" : "FAILED"} />
                        <span className="num text-xs text-muted">{c.duration_ms} ms</span>
                      </div>
                      <div className="grid gap-2 lg:grid-cols-2">
                        <div><div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">arguments</div><Json value={c.arguments} /></div>
                        <div><div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">result</div><Json value={c.error ?? c.result} /></div>
                      </div>
                    </div>))}
                </div>)}
            </Card>);
        })}
      </div>

      {later.length > 0 && (
        <div>
          <h3 className="mb-2 mt-8 text-sm font-semibold text-forest-950">Human Approval Controller: decision events</h3>
          <div className="space-y-2">
            {later.map((r) => (
              <Card key={r.id} className="!p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold">#{r.seq}</span><StatusBadge status={r.status} />
                  <span className="text-muted">{r.summary}</span></div>
                <div className="mt-2 flex flex-wrap gap-1.5">{r.tool_calls.map((c) => <span key={c.seq} className="rounded bg-surface px-2 py-0.5 font-mono text-[11px] text-forest-800">{c.tool}() · {c.status}</span>)}</div>
              </Card>))}
          </div>
        </div>)}
    </div>
  );
}
