import type { PlanStatus } from "../data/types";
import type { PipelineStage, StageState, ToolCall } from "../data/pipeline";
import { Ban, Check, Loader2, Minus, X } from "lucide-react";
import { cx } from "./ui";
import { tr } from "../i18n/core";

type Vis = "done" | "warn" | "run" | "wait" | "fail" | "blocked" | "skip";
const VIS: Record<StageState, Vis> = {
  completed: "done", warning: "warn", running: "run", pending: "wait", failed: "fail", blocked: "blocked", skipped: "skip", not_run: "skip",
};
const SR: Record<Vis, string> = {
  done: "(complete)", warn: "(completed with warnings)", run: "(running)", wait: "(waiting)", fail: "(failed)", blocked: "(blocked)", skip: "(not run)",
};

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

/** The recorded tool calls of one agent: what it asked for, what came back and how long it took. */
function Evidence({ calls }: { calls: ToolCall[] }) {
  return (
    <details data-testid="agent-evidence" className="mt-2">
      <summary className="cursor-pointer text-[11px] text-muted hover:text-soft">{tr("Evidence: {n} tool calls", { n: calls.length })}</summary>
      <ul className="mt-2 space-y-2">
        {calls.map((c, i) => (
          <li key={i} className="rounded-lg border border-line/70 bg-base/60 px-3 py-2" data-external={c.service ?? undefined}>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span dir="ltr" className="break-all font-mono text-soft">{c.tool}</span>
              {c.service && <span className="rounded bg-lime/15 px-1.5 py-px text-[10px] text-lime">{tr("External tool")} · <bdi>{c.service}</bdi></span>}
              {!c.ok && <span className="rounded bg-bad/15 px-1.5 py-px text-[10px] text-bad">{tr("Failed")}</span>}
              <span dir="ltr" className="num ms-auto font-mono text-faint">{c.ms} ms</span>
            </div>
            {c.error && <div dir="auto" className="mt-1 break-words text-xs text-bad">{c.error}</div>}
            <pre dir="ltr" tabIndex={0} className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[10.5px] leading-snug text-muted">{`input  ${show(c.input)}\noutput ${show(c.output)}`}</pre>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Eight-stage agent pipeline. With `stages` (from the run's trace) each agent shows its real state —
 * completed, warning, blocked, failed or not run. Without it, `step` = index of the running stage
 * (-1 idle, agents.length = finished); `failed` is only meaningful together with `stages`.
 */
export function Pipeline({ step, failed, agents = [], unavailable, stages }:
  { step: number; failed?: boolean; agents?: { name: string; role: string }[]; /** The agent list could not be loaded. */ unavailable?: boolean; stages?: PipelineStage[] | null }) {
  const list = stages?.length ? stages : agents.map((a) => ({ ...a, state: undefined as StageState | undefined, summary: null as string | null | undefined }));
  const n = list.length;
  if (!n) return unavailable ? <p role="alert" className="text-sm text-muted">{tr("The agent list could not be loaded.")}</p> : <div className="skeleton h-40" aria-busy="true" aria-label={tr("Loading")} />;
  const settled = stages?.length ? stages.filter((s) => s.state !== "pending" && s.state !== "running" && s.state !== "not_run" && s.state !== "skipped").length : Math.max(0, Math.min(n, step));
  const done = Math.max(0, Math.min(n, settled));
  const pct = step < 0 && !stages?.length ? 0 : (done / n) * 100;
  const idle = step < 0 && !stages?.length;
  const stopped = failed || !!stages?.some((s) => s.state === "failed" || s.state === "blocked");
  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/[.06]" role="progressbar" aria-label={tr("Pipeline progress")}
          aria-valuemin={0} aria-valuemax={n} aria-valuenow={done} aria-valuetext={idle ? tr("Not started") : tr("{done} of {n} stages complete", { done, n })}>
          <div className={cx("h-full rounded-full transition-[width] duration-500 ease-out", stopped ? "bg-amber" : "bg-gradient-to-r from-lime-2 to-lime")} style={{ width: `${pct}%` }} />
          {!idle && !stopped && step < n && <div className="sweep absolute inset-y-0 start-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent" />}
        </div>
        <span className="num w-16 text-end font-mono text-[11px] text-muted">{idle ? tr("idle") : `${done}/${n}`}</span>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {list.map((a, i) => {
          const st: Vis = a.state ? VIS[a.state] : i < step ? "done" : i === step ? "run" : "wait";
          const showSummary = st !== "run" && st !== "wait" && st !== "skip" && a.summary;
          return (
            <li key={a.name} aria-current={st === "run" ? "step" : undefined} data-state={a.state ?? st}
              className={cx("relative flex items-start gap-3 overflow-hidden rounded-xl border px-4 py-3 transition-all duration-300",
                st === "run" ? "border-lime/40 bg-lime/[.05] shadow-[0_0_0_3px_rgba(198,244,50,.06)]"
                  : st === "fail" ? "border-bad/40 bg-bad/[.06]"
                  : st === "blocked" ? "border-amber/40 bg-amber/[.06]"
                  : st === "done" || st === "warn" ? "border-line bg-base/60"
                  : st === "skip" ? "border-dashed border-line/70 bg-transparent opacity-60"
                  : idle ? "border-line/70 bg-base/30" : "border-line/60 opacity-55")}>
              <span className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full font-mono text-[10.5px]",
                st === "done" ? "bg-lime text-lime-ink" : st === "warn" ? "bg-amber text-lime-ink" : st === "run" ? "bg-lime/15 text-lime ring-1 ring-lime/40"
                  : st === "fail" ? "bg-bad/20 text-bad" : st === "blocked" ? "bg-amber/20 text-amber" : "bg-raised text-faint ring-1 ring-white/[.06]")}>
                {st === "done" || st === "warn" ? <Check className="h-3.5 w-3.5" aria-hidden /> : st === "run" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  : st === "fail" ? <X className="h-3.5 w-3.5" aria-hidden /> : st === "blocked" ? <Ban className="h-3.5 w-3.5" aria-hidden />
                  : st === "skip" ? <Minus className="h-3.5 w-3.5" aria-hidden /> : String(i + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink">{tr(a.name)}
                  {(st === "fail" || st === "blocked" || st === "skip") && (
                    <span className={cx("rounded px-1.5 py-px font-mono text-[10px] uppercase", st === "fail" ? "bg-bad/15 text-bad" : st === "blocked" ? "bg-amber/15 text-amber" : "text-faint")}>
                      {tr(st === "fail" ? "Failed" : st === "blocked" ? "Blocked" : "Not run")}
                    </span>
                  )}
                  <span className="sr-only">{tr(SR[st])}</span>
                  {"calls" in a && [...new Set(a.calls?.filter((c) => c.service && c.ok).map((c) => c.service))].map((s) => <span key={s} className="rounded bg-lime/15 px-1.5 py-px text-[10px] text-lime"><bdi>{s}</bdi></span>)}
                  {"ms" in a && a.ms != null && <span dir="ltr" className="num font-mono text-[10px] text-faint">{(a.ms / 1000).toFixed(1)} s</span>}
                </div>
                <div className="text-xs leading-snug text-muted">{tr(a.role)}</div>
                {showSummary && <div dir="auto" data-testid="agent-summary" className={cx("mt-1 break-words text-xs leading-snug", st === "fail" ? "text-bad" : st === "done" ? "text-soft" : "text-amber")}>{a.summary}</div>}
                {"calls" in a && !!a.calls?.length && <Evidence calls={a.calls} />}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const LIFE = ["Generated", "Validated", "Human review", "Approved", "Released"] as const;
/** Where a plan sits in its lifecycle. Terminal-negative states stop the track at the stage they ended. */
export function Lifecycle({ status }: { status: PlanStatus }) {
  const at: Record<PlanStatus, { i: number; end?: "bad" | "muted"; note?: string }> = {
    INVALID: { i: 1, end: "bad", note: "Failed validation" },
    PENDING_APPROVAL: { i: 2 }, REJECTED: { i: 2, end: "bad", note: "Rejected" },
    APPROVED: { i: 3 }, EXECUTED: { i: 4 }, SUPERSEDED: { i: 2, end: "muted", note: "Superseded" },
  };
  const s = at[status];
  return (
    <ol className="flex items-center gap-0 text-[11px]" aria-label={tr("Plan lifecycle")}>
      {LIFE.map((l, i) => {
        const done = i < s.i || (i === s.i && status === "EXECUTED");
        const cur = i === s.i;
        const tone = cur && s.end === "bad" ? "bad" : cur && s.end === "muted" ? "muted" : done ? "done" : cur ? "cur" : "wait";
        return (
          <li key={l} className="flex min-w-0 items-center" aria-current={cur ? "step" : undefined}>
            {i > 0 && <span className={cx("mx-1.5 h-px w-4 sm:w-7", i <= s.i ? "bg-lime/50" : "bg-white/10")} aria-hidden />}
            <span className={cx("flex items-center gap-1.5 whitespace-nowrap",
              tone === "done" ? "text-soft" : tone === "cur" ? "font-medium text-amber" : tone === "bad" ? "font-medium text-bad" : tone === "muted" ? "text-muted" : "text-faint")}>
              <span className={cx("grid h-4 w-4 place-items-center rounded-full",
                tone === "done" ? "bg-lime text-lime-ink" : tone === "cur" ? "ring-1 ring-amber" : tone === "bad" ? "bg-bad/20" : "ring-1 ring-white/15")}>
                {tone === "done" ? <Check className="h-2.5 w-2.5" aria-hidden /> : tone === "bad" ? <X className="h-2.5 w-2.5" aria-hidden /> : tone === "cur" ? <span className="h-1.5 w-1.5 rounded-full bg-amber animate-pulse-dot" /> : null}
              </span>
              <span className={cx(!cur && "hidden md:inline")}>{tr(cur && s.note ? s.note : l)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
