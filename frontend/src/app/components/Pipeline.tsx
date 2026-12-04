import type { PlanStatus } from "../data/types";
import { Check, Loader2, X } from "lucide-react";
import { AGENTS } from "../data/mock/dataset";
import { cx } from "./ui";

/** Eight-stage agent pipeline. `step` = index of the running stage (-1 idle, AGENTS.length = finished). */
export function Pipeline({ step, failed }: { step: number; failed?: boolean }) {
  const n = AGENTS.length;
  const done = Math.max(0, Math.min(n, step));
  const pct = step < 0 ? 0 : (done / n) * 100;
  const idle = step < 0;
  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/[.06]" role="progressbar" aria-label="Pipeline progress"
          aria-valuemin={0} aria-valuemax={n} aria-valuenow={done} aria-valuetext={idle ? "Not started" : `${done} of ${n} stages complete`}>
          <div className={cx("h-full rounded-full transition-[width] duration-500 ease-out", failed ? "bg-bad" : "bg-gradient-to-r from-lime-2 to-lime")} style={{ width: `${pct}%` }} />
          {!idle && !failed && step < n && <div className="sweep absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent" />}
        </div>
        <span className="num w-16 text-right font-mono text-[11px] text-muted">{idle ? "idle" : `${done}/${n}`}</span>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {AGENTS.map((a, i) => {
          const st = failed && i === step ? "fail" : i < step ? "done" : i === step ? "run" : "wait";
          return (
            <li key={a.name} aria-current={st === "run" ? "step" : undefined}
              className={cx("relative flex items-start gap-3 overflow-hidden rounded-xl border px-4 py-3 transition-all duration-300",
                st === "run" ? "border-lime/40 bg-lime/[.05] shadow-[0_0_0_3px_rgba(198,244,50,.06)]" : st === "fail" ? "border-bad/40 bg-bad/[.06]" : st === "done" ? "border-line bg-base/60" : idle ? "border-line/70 bg-base/30" : "border-line/60 opacity-55")}>
              <span className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full font-mono text-[10.5px]",
                st === "done" ? "bg-lime text-lime-ink" : st === "run" ? "bg-lime/15 text-lime ring-1 ring-lime/40" : st === "fail" ? "bg-bad/20 text-bad" : "bg-raised text-faint ring-1 ring-white/[.06]")}>
                {st === "done" ? <Check className="h-3.5 w-3.5" aria-hidden /> : st === "run" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : st === "fail" ? <X className="h-3.5 w-3.5" aria-hidden /> : String(i + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm text-ink">{a.name}
                  <span className="sr-only">{st === "done" ? "(complete)" : st === "run" ? "(running)" : st === "fail" ? "(failed)" : "(waiting)"}</span>
                </div>
                <div className="text-xs leading-snug text-muted">{a.role}</div>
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
    <ol className="flex items-center gap-0 text-[11px]" aria-label="Plan lifecycle">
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
              <span className={cx(!cur && "hidden md:inline")}>{cur && s.note ? s.note : l}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
