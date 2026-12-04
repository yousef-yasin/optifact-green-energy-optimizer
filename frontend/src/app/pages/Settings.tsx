import { useEffect, useState } from "react";
import { Database, RotateCcw, Save } from "lucide-react";
import type { Weights, WorkspaceSettings } from "../data/types";
import { data } from "../data/service";
import { dateTime } from "../lib/format";
import { notifyPlansChanged } from "../components/Shell";
import { DEFAULT_SETTINGS, useSettings, useToast } from "../lib/settings";
import { Badge, Button, Field, PageHeader, Panel, Slider, Toggle, NumberInput, inputCls } from "../components/ui";

export default function Settings() {
  const { settings, save, reset } = useSettings();
  const toast = useToast();
  const [s, setS] = useState<WorkspaceSettings>(settings);
  useEffect(() => setS(settings), [settings]);
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const set = <K extends keyof WorkspaceSettings>(k: K, v: WorkspaceSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const setW = (k: keyof Weights, v: number) => setS((x) => ({ ...x, defaultWeights: { ...x.defaultWeights, [k]: v } }));
  const nameErr = !s.workspaceName.trim() ? "Workspace name is required" : null;
  const commit = () => { const e = save(s); toast(e ? "bad" : "good", e ?? "Settings saved."); };
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [store, setStore] = useState(() => data.persistence());
  async function resetDemo() {
    setResetting(true);
    try { await data.resetDemo(); notifyPlansChanged(); setStore(data.persistence()); toast("good", "Demo data restored to the original synthetic scenarios."); }
    catch (e) { toast("bad", (e as Error).message); }
    finally { setResetting(false); setConfirmReset(false); }
  }

  return (
    <div className="space-y-5 pb-16">
      <PageHeader eyebrow="Settings" title="Workspace configuration" description="Preferences are stored in this browser. Plant data and tariffs come from the connected data source."
        actions={<>
          <Button variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={() => { const e = reset(); toast(e ? "bad" : "info", e ?? "Settings restored to defaults."); }} disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)}>Reset</Button>
          <Button variant="primary" icon={<Save className="h-4 w-4" />} disabled={!dirty || !!nameErr} onClick={commit}>Save changes</Button>
        </>} />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel index="01" title="Workspace" subtitle="Identity and regional preferences">
          <div className="space-y-4">
            <Field label="Workspace name" htmlFor="ws" hint={nameErr ?? undefined}><input id="ws" className={inputCls} value={s.workspaceName} maxLength={60} onChange={(e) => set("workspaceName", e.target.value)} aria-invalid={!!nameErr} /></Field>
            <Field label="Currency" hint="Defined by the plant dataset"><input className={inputCls} value="JOD" disabled /></Field>
          </div>
        </Panel>

        <Panel index="02" title="Approval policy" subtitle="Governance applied in the Approvals view">
          <div className="space-y-5">
            <Field label="Default reviewer" htmlFor="rv"><input id="rv" className={inputCls} value={s.reviewer} onChange={(e) => set("reviewer", e.target.value)} /></Field>
            <Toggle label="Require a comment to approve" description="Rejections always require a reason" checked={s.requireCommentOnApprove} onChange={(v) => set("requireCommentOnApprove", v)} />
            <Slider label="Recommend a second reviewer above cost change of" value={s.dualApprovalAbovePct} min={5} max={30} step={1} onChange={(v) => set("dualApprovalAbovePct", v)} display={`${s.dualApprovalAbovePct}%`} />
          </div>
        </Panel>

        <Panel index="03" title="Optimization defaults" subtitle="Pre-filled in new scenarios">
          <div className="space-y-4">
            {(["cost", "energy", "waste", "peak"] as const).map((k) => <Slider key={k} label={k[0].toUpperCase() + k.slice(1)} value={s.defaultWeights[k]} onChange={(v) => setW(k, v)} />)}
            <div className="grid grid-cols-2 gap-4 pt-1">
              <Field label="Time limit (s)" htmlFor="dtl"><NumberInput id="dtl" min={5} max={300} value={s.timeLimitS} onChange={(v) => set("timeLimitS", v)} /></Field>
              <Field label="Workers" htmlFor="dwk"><NumberInput id="dwk" min={1} max={16} value={s.workers} onChange={(v) => set("workers", v)} /></Field>
            </div>
          </div>
        </Panel>

        <Panel index="04" title="Appearance">
          <div className="space-y-5">
            <Toggle label="Reduce motion" description="Disable chart and transition animations" checked={s.reduceMotion} onChange={(v) => set("reduceMotion", v)} />
            <Toggle label="Compact density" description="Tighter typography for large screens" checked={s.compact} onChange={(v) => set("compact", v)} />
          </div>
        </Panel>

        <Panel index="05" title="Data source" subtitle="Where the interface reads plant data" className="lg:col-span-2">
          <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
            <div className="flex gap-3 rounded-xl border border-lime/25 bg-lime/[.04] p-4">
              <Database className="mt-0.5 h-5 w-5 text-lime" />
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">Mock service <Badge tone="lime" dot>Active</Badge></div>
                <p className="mt-1 text-xs leading-relaxed text-muted">Synthetic polymer-packaging plant with a client-side demo scheduler. Source: <span className="font-mono">src/data/mock</span> · mode <span className="font-mono">{data.source}</span>.</p>
              </div>
            </div>
            <div className="flex gap-3 rounded-xl border border-line bg-base/60 p-4">
              <Database className="mt-0.5 h-5 w-5 text-faint" />
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">OPTIFACT API <Badge>Not connected</Badge></div>
                <p className="mt-1 text-xs leading-relaxed text-muted">FastAPI + CP-SAT backend. Implement the <span className="font-mono">DataService</span> adapter in <span className="font-mono">src/app/data/service.ts</span> and set <span className="font-mono">VITE_DATA_SOURCE=api</span>.</p>
              </div>
            </div>
          </div>
          <div className="mt-5 grid gap-5 border-t border-line pt-5 md:grid-cols-2">
            <Slider label="Demo: simulated latency" value={s.demoLatencyMs} min={0} max={2000} step={50} onChange={(v) => set("demoLatencyMs", v)} display={`${s.demoLatencyMs} ms`} />
            <Toggle label="Demo: fail requests" description="Exercise error states across the app" checked={s.demoFailRequests} onChange={(v) => set("demoFailRequests", v)} />
          </div>
          {store && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
              <div className="text-sm">
                <div className="font-medium">Demo data in this browser</div>
                <p className="mt-1 text-xs text-muted" data-testid="persistence-status">
                  {store.persistent ? "Scenarios, decisions and releases are saved locally" : "Browser storage is unavailable — demo changes last only for this session"}
                  {store.savedAt ? ` · last saved ${dateTime(store.savedAt)}` : ""}.
                  {store.lastError && <span className="block text-bad">{store.lastError}</span>}
                </p>
              </div>
              {confirmReset ? (
                <div className="flex items-center gap-2" role="group" aria-label="Confirm demo data reset">
                  <span className="text-xs text-amber">Discard all demo runs and decisions?</span>
                  <Button size="sm" variant="danger" loading={resetting} onClick={resetDemo}>Reset demo data</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmReset(false)} disabled={resetting}>Cancel</Button>
                </div>
              ) : <Button size="sm" variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setConfirmReset(true)}>Reset demo data…</Button>}
            </div>
          )}
        </Panel>
      </div>

      {dirty && (
        <div className="glass fixed inset-x-4 bottom-20 z-30 mx-auto flex max-w-lg items-center justify-between gap-3 rounded-xl border border-line-strong px-4 py-3 shadow-2xl animate-fade-up lg:bottom-6">
          <span className="text-sm text-soft">You have unsaved changes</span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setS(settings)}>Discard</Button>
            <Button size="sm" variant="primary" disabled={!!nameErr} onClick={commit}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}
