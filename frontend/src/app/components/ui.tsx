import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Inbox, Loader2, RotateCw, X, XCircle } from "lucide-react";
import type { PlanStatus } from "../data/types";
import { dirOf, getLang, tr } from "../i18n/core";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ── Button ────────────────────────────────────────────────────────────────
type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode };
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "secondary", size = "md", loading, icon, children, className, ...rest }, ref) {
  const v = {
    primary: "bg-lime text-lime-ink hover:bg-[#d4ff4a] shadow-[0_0_0_1px_rgba(198,244,50,.4),0_8px_24px_-8px_rgba(198,244,50,.45)] font-semibold",
    secondary: "bg-raised text-ink border border-line-strong hover:bg-hover hover:border-[#3a413a]",
    ghost: "text-soft hover:bg-hover hover:text-ink",
    danger: "bg-bad/12 text-bad border border-bad/30 hover:bg-bad/20",
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      ref={ref}
      aria-busy={loading || undefined}
      disabled={rest.disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg transition-all duration-150 active:scale-[.98] disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm", v, className,
      )}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

// ── Panel ─────────────────────────────────────────────────────────────────
export function Panel({ title, subtitle, actions, children, className, pad = true, id, index, instrument }:
  { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean; id?: string;
    /** Two-digit mono marker shown before the title, e.g. "01". */ index?: string; /** Signature corner marks for primary panels. */ instrument?: boolean }) {
  return (
    <section id={id} className={cx("hairline relative min-w-0 rounded-2xl border border-line bg-panel/80 animate-fade-up", instrument && "instrument", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-[18px]">
          <div className="min-w-0">
            {title && (
              <h2 className="flex items-center gap-2.5 text-[14px] font-semibold tracking-[-0.005em] text-ink">
                {index && <span className="font-mono text-[10px] font-medium tracking-[.14em] text-lime/70" aria-hidden>{index}</span>}
                {title}
              </h2>
            )}
            {subtitle && <p className={cx("mt-1 text-[12.5px] leading-snug text-muted", index && "ps-[30px]")}>{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(pad && "p-5", pad && !!(title || actions) && "pt-4")}>{children}</div>
    </section>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4 animate-fade-up">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-2.5 flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[.22em] text-lime/85">
            <span className="h-px w-6 bg-gradient-to-r from-lime to-lime/0" aria-hidden />{eyebrow}
          </div>
        )}
        <h1 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em] text-ink sm:text-[32px]">{title}</h1>
        {description && <p className="mt-2.5 max-w-2xl text-[14px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ── Delta & stats ─────────────────────────────────────────────────────────
/** A Latin run (value + unit, product code, "61 → 70 h") that must read left to right inside Arabic text. */
export const Ltr = ({ children, className }: { children: ReactNode; className?: string }) => <bdi dir="ltr" className={className}>{children}</bdi>;
/** Figure and unit side by side: "135 kW" in both languages; a translated unit follows the text direction instead. */
export const Figure = ({ unit, children, className }: { unit?: string; children: ReactNode; className?: string }) => (
  <span dir={unit && /[\u0600-\u06ff]/.test(unit) ? undefined : "ltr"} className={cx("inline-flex items-baseline", className)}>{children}</span>
);

/** good = direction that is favourable (e.g. "down" for cost). */
export function Delta({ value, good = "down", suffix = "%", d = 1, className }: { value: number; good?: "down" | "up"; suffix?: string; d?: number; className?: string }) {
  if (!Number.isFinite(value)) return null; // the source has no figure to compare
  const flat = Math.abs(value) < 0.05;
  const favourable = flat ? null : (value < 0) === (good === "down");
  return (
    <span className={cx("num inline-flex items-center gap-1 rounded-full px-2 py-[3px] font-mono text-[11px] font-medium leading-none ring-1 ring-inset",
      flat ? "bg-white/[.04] text-muted ring-white/[.06]" : favourable ? "bg-lime/[.09] text-lime ring-lime/20" : "bg-amber/[.09] text-amber ring-amber/25", className)}
      title={tr(flat ? "No change" : favourable ? "Favourable change" : "Unfavourable change")}>
      {!flat && <svg viewBox="0 0 8 8" className={cx("h-[7px] w-[7px]", value > 0 && "rotate-180")} aria-hidden><path d="M4 7 0.5 1h7z" fill="currentColor" /></svg>}
      <bdi dir="ltr">{value > 0 ? "+" : value < 0 ? "−" : "±"}{Math.abs(value).toFixed(d)}{suffix}</bdi>
    </span>
  );
}

export function Stat({ label, value, unit, delta, foot, accent }: { label: string; value: ReactNode; unit?: string; delta?: ReactNode; foot?: ReactNode; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="mt-2">
        <Figure unit={unit} className="gap-1.5">
          <span className={cx("num text-[26px] font-semibold leading-none tracking-[-0.02em]", accent ? "text-lime" : "text-ink")}>{value}</span>
          {unit && <span className="text-xs text-muted">{unit}</span>}
        </Figure>
      </div>
      {(delta || foot) && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">{delta}{foot}</div>}
    </div>
  );
}

export function Meter({ value, max = 100, tone = "lime", className, label, segments }: { value: number; max?: number; tone?: "lime" | "amber" | "muted" | "info"; className?: string; label?: string; segments?: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  if (segments) {
    const on = Math.round((pct / 100) * segments);
    const c = { lime: "bg-lime", amber: "bg-amber", muted: "bg-faint", info: "bg-info" }[tone];
    return (
      <div className={cx("flex h-2 gap-[2px]", className)} role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
        {Array.from({ length: segments }, (_, i) => (
          <span key={i} className={cx("flex-1 rounded-[1px] transition-colors duration-500", i < on ? c : "bg-white/[.06]", i < on && tone === "lime" && i === on - 1 && "shadow-[0_0_8px_rgba(198,244,50,.6)]")}
            style={{ transitionDelay: `${i * 12}ms` }} />
        ))}
      </div>
    );
  }
  return (
    <div className={cx("h-1.5 overflow-hidden rounded-full bg-white/[.06]", className)} role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <div className={cx("h-full rounded-full transition-[width] duration-700 ease-out",
        tone === "lime" ? "bg-gradient-to-r from-lime-2 to-lime" : tone === "amber" ? "bg-amber" : tone === "info" ? "bg-info" : "bg-faint")} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ── Badges ────────────────────────────────────────────────────────────────
export function Badge({ children, tone = "neutral", dot, className }: { children: ReactNode; tone?: "neutral" | "lime" | "amber" | "bad" | "info"; dot?: boolean; className?: string }) {
  const t = {
    neutral: "bg-white/[.05] text-soft border-white/[.07]", lime: "bg-lime/10 text-lime border-lime/20",
    amber: "bg-amber/10 text-amber border-amber/25", bad: "bg-bad/10 text-bad border-bad/25", info: "bg-info/10 text-info border-info/25",
  }[tone];
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", t, className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}{children}
    </span>
  );
}

const STATUS: Record<PlanStatus, { label: string; tone: "neutral" | "lime" | "amber" | "bad" | "info" }> = {
  PENDING_APPROVAL: { label: "Awaiting approval", tone: "amber" }, APPROVED: { label: "Approved", tone: "lime" },
  EXECUTED: { label: "Released", tone: "info" }, REJECTED: { label: "Rejected", tone: "bad" },
  SUPERSEDED: { label: "Superseded", tone: "neutral" }, INVALID: { label: "Invalid", tone: "bad" },
};
export const StatusBadge = ({ status }: { status: PlanStatus }) => <Badge tone={STATUS[status].tone} dot>{tr(STATUS[status].label)}</Badge>;

export const MockTag = ({ children = "Demo data" }: { children?: ReactNode }) => (
  <span className="inline-flex items-center rounded border border-dashed border-amber/40 px-1.5 py-px font-mono text-[10px] uppercase tracking-wider text-amber/90">{typeof children === "string" ? tr(children) : children}</span>
);

// ── Tabs / segmented ──────────────────────────────────────────────────────
export function Segmented<T extends string>({ value, onChange, options, size = "md", label }:
  { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; size?: "sm" | "md"; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-base p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={cx("whitespace-nowrap rounded-md font-medium transition-all", size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-[13px]",
            o.value === value ? "bg-raised text-ink shadow-[0_1px_0_rgba(255,255,255,.05)_inset,0_2px_8px_-2px_rgba(0,0,0,.6)] ring-1 ring-white/[.07]" : "text-muted hover:bg-white/[.03] hover:text-soft")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ── States ────────────────────────────────────────────────────────────────
export const Skeleton = ({ className }: { className?: string }) => <div className={cx("skeleton", className)} aria-hidden />;

export function PageSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label={tr("Loading")}>
      <Skeleton className="h-9 w-64" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
      <Skeleton className="h-80 rounded-2xl" />
    </div>
  );
}

export function ErrorState({ message, onRetry, empty }: { message: string; onRetry?: () => void; empty?: boolean }) {
  if (empty) return <EmptyState title={tr("Nothing here yet")} body={tr(message)} action={onRetry && <Button size="sm" onClick={onRetry} icon={<RotateCw className="h-3.5 w-3.5" />}>{tr("Refresh")}</Button>} />;
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-bad/20 bg-bad/[.04] px-6 py-14 text-center animate-fade-up" role="alert">
      <div className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-bad/10"><AlertTriangle className="h-5 w-5 text-bad" /></div>
      <h3 className="text-sm font-semibold">{tr("Couldn’t load this view")}</h3>
      <p className="mt-1 max-w-md text-sm text-muted">{tr(message)}</p>
      {onRetry && <Button className="mt-5" size="sm" onClick={onRetry} icon={<RotateCw className="h-3.5 w-3.5" />}>{tr("Retry")}</Button>}
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid h-11 w-11 place-items-center rounded-full border border-line bg-raised text-muted">{icon ?? <Inbox className="h-5 w-5" />}</div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {body && <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const CheckIcon = ({ ok }: { ok: boolean }) => ok
  ? <CheckCircle2 className="h-4 w-4 shrink-0 text-good" aria-label={tr("passed")} />
  : <XCircle className="h-4 w-4 shrink-0 text-bad" aria-label={tr("failed")} />;

// ── Form controls ─────────────────────────────────────────────────────────
export const inputCls = "h-10 w-full rounded-lg border border-line-strong bg-base px-3 text-sm text-ink placeholder:text-faint transition focus:border-lime/50 focus:outline-none focus:ring-2 focus:ring-lime/15";

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-soft">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-xs text-faint">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span>
        <span className="block text-sm text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-lime" : "bg-line-strong")}>
        <span className={cx("absolute top-0.5 h-4 w-4 rounded-full shadow transition-all", checked ? "start-[18px] bg-lime-ink" : "start-0.5 bg-soft")} />
      </button>
    </label>
  );
}

export function Slider({ label, value, onChange, min = 0, max = 1, step = 0.05, display }:
  { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; display?: string }) {
  const pct = ((value - min) / (max - min)) * 100;
  // The native thumb starts at the inline-start edge (right in RTL) and its 16 px travel inside the track; the fill follows its centre.
  const fill = `calc(${pct}% + ${(8 - pct * 0.16).toFixed(2)}px)`;
  const towards = dirOf(getLang()) === "rtl" ? "left" : "right";
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-medium text-soft">{label}</span>
        <bdi dir="ltr" className="num font-mono text-ink">{display ?? value.toFixed(2)}</bdi>
      </div>
      <input type="range" aria-label={label} aria-valuetext={display ?? value.toFixed(2)} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full"
        style={{ background: `linear-gradient(to ${towards}, #c6f432 ${fill}, #2e342e ${fill})` }} />
    </div>
  );
}

// ── Signature primitives ──────────────────────────────────────────────────
const prefersReduced = () => typeof window !== "undefined" &&
  (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("reduce-motion"));

/** Animated number (ease-out count from the previous value). Renders the final value immediately for reduced motion. */
export function CountUp({ value, format, duration = 700 }: { value: number; format: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value * 0.86);
  useEffect(() => {
    if (prefersReduced()) { setShown(value); from.current = value; return; }
    const start = performance.now(), a = from.current, b = value;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / duration), e = 1 - Math.pow(1 - k, 3);
      setShown(a + (b - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{format(shown)}</>;
}

/** Lightweight SVG sparkline (no chart library). */
export function Spark({ values, color = "#c6f432", height = 32, className, fill = true, strokeWidth = 1.5, label }:
  { values: number[]; color?: string; height?: number; className?: string; fill?: boolean; strokeWidth?: number; label?: string }) {
  const id = useRef(`sk${Math.random().toString(36).slice(2, 8)}`).current;
  if (values.length < 2) return <div style={{ height }} className={className} />;
  const W = 100, max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, height - 2 - ((v - min) / span) * (height - 4)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={cx("block w-full overflow-visible", className)} style={{ height }}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {fill && <path d={`${d} L${W} ${height} L0 ${height} Z`} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="2.2" fill={color} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export type OpState = "RUNNING" | "CHANGEOVER" | "IDLE" | "MAINTENANCE" | "UNSTAFFED";
const OP_STATE: Record<OpState, { label: string; text: string; ring: string }> = {
  RUNNING: { label: "Running", text: "text-lime", ring: "border-lime/30 bg-lime/[.08]" },
  CHANGEOVER: { label: "Changeover", text: "text-amber", ring: "border-amber/30 bg-amber/[.08]" },
  MAINTENANCE: { label: "Maintenance", text: "text-info", ring: "border-info/30 bg-info/[.08]" },
  IDLE: { label: "Standby", text: "text-soft", ring: "border-white/10 bg-white/[.03]" },
  UNSTAFFED: { label: "Unstaffed", text: "text-muted", ring: "border-white/10 bg-transparent" },
};
/** Machine state with a distinct glyph per state, so state never relies on colour alone. */
export function StateIndicator({ state, compact }: { state: OpState; compact?: boolean }) {
  const s = OP_STATE[state];
  const glyph = {
    RUNNING: <span className="relative flex h-2 w-2"><span className="absolute inset-0 rounded-full bg-lime animate-pulse-dot" /><span className="h-2 w-2 rounded-full bg-lime" /></span>,
    CHANGEOVER: <svg viewBox="0 0 10 10" className="spin-slow h-2.5 w-2.5" aria-hidden><path d="M5 1a4 4 0 1 1-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
    MAINTENANCE: <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" aria-hidden><rect x="1.5" y="1.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M3.5 5h3" stroke="currentColor" strokeWidth="1.5" /></svg>,
    IDLE: <span className="h-2 w-2 rounded-full border-[1.5px] border-current" />,
    UNSTAFFED: <span className="h-[1.5px] w-2.5 rounded bg-current" />,
  }[state];
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-medium", compact ? "px-1.5 py-px text-[10.5px]" : "px-2 py-0.5 text-[11px]", s.ring, s.text)}>
      {glyph}{tr(s.label)}
    </span>
  );
}

/** Mono micro-label used for instrument-style annotations. */
export const Micro = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cx("font-mono text-[10.5px] uppercase tracking-[.14em] text-faint", className)}>{children}</span>
);

/** Number input that lets the user type freely and clamps on blur / Enter (no jumping while typing). */
export function NumberInput({ id, value, onChange, min, max, step = 1, className, ...rest }:
  { id?: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; className?: string; "aria-describedby"?: string }) {
  const [raw, setRaw] = useState(String(value));
  useEffect(() => setRaw(String(value)), [value]);
  const commit = () => {
    const n = Number(raw);
    const v = raw.trim() === "" || !Number.isFinite(n) ? value : Math.min(max, Math.max(min, Math.round(n / step) * step));
    setRaw(String(v));
    if (v !== value) onChange(v);
  };
  return (
    <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={raw} {...rest}
      className={cx(inputCls, className)} onChange={(e) => setRaw(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
  );
}

// ── Drawer ────────────────────────────────────────────────────────────────
export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => { window.removeEventListener("keydown", k); opener?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <button className="absolute inset-0 bg-black/60 backdrop-blur-sm" aria-hidden="true" tabIndex={-1} onClick={onClose} />
      <aside className="glass absolute inset-y-0 end-0 flex w-full max-w-xl flex-col border-s border-line-strong shadow-2xl animate-fade-up">
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 id="drawer-title" className="min-w-0 text-sm font-semibold">{title}</h2>
          <Button ref={closeRef} variant="ghost" size="sm" onClick={onClose} aria-label={tr("Close panel")}><X className="h-4 w-4" /></Button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </aside>
    </div>
  );
}
