import { type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, Lock, XCircle } from "lucide-react";

export function Card({ children, className = "", pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return <div className={`rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(16,40,30,.04)] ${pad ? "p-5" : ""} ${className}`}>{children}</div>;
}

export function SectionTitle({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function PageHeader({ eyebrow, title, sub, right }: { eyebrow: string; title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[.14em] text-energy-600">{eyebrow}</div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-forest-950">{title}</h1>
        {sub && <div className="mt-1 max-w-3xl text-sm text-muted">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

const TONES: Record<string, string> = {
  green: "bg-forest-50 text-forest-700 ring-forest-100",
  orange: "bg-energy-50 text-energy-600 ring-energy-100",
  red: "bg-red-50 text-red-700 ring-red-100",
  gray: "bg-stone-100 text-stone-600 ring-stone-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-100",
  dark: "bg-forest-900 text-white ring-forest-900",
};

export function Badge({ children, tone = "gray", className = "" }: { children: ReactNode; tone?: keyof typeof TONES | string; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONES[tone] ?? TONES.gray} ${className}`}>{children}</span>;
}

const STATUS_TONE: Record<string, string> = {
  OPTIMAL: "green", FEASIBLE: "blue", INFEASIBLE: "red", UNKNOWN: "orange", NO_SOLUTION: "orange",
  COMPLETED: "green", WARNING: "orange", BLOCKED: "red", FAILED: "red", RUNNING: "blue", PENDING: "gray",
  AWAITING_APPROVAL: "orange", PENDING_APPROVAL: "orange", APPROVED: "green", EXECUTED: "dark", REJECTED: "red",
  SUPERSEDED: "gray", INVALID: "red", REFERENCE: "gray", CREATED: "gray",
};

export function StatusBadge({ status }: { status: string }) {
  const tone = STATUS_TONE[status] ?? "gray";
  const Icon = tone === "green" || tone === "dark" ? CheckCircle2 : tone === "red" ? XCircle : status === "RUNNING" ? Loader2 :
    tone === "orange" ? AlertTriangle : CircleDashed;
  return (
    <Badge tone={tone}>
      <Icon size={12} className={status === "RUNNING" ? "animate-spin" : ""} />
      {status.replace(/_/g, " ")}
    </Badge>
  );
}

export function Button({ children, onClick, variant = "primary", disabled, type = "button", className = "", title }: {
  children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "danger" | "energy" | "ghost";
  disabled?: boolean; type?: "button" | "submit"; className?: string; title?: string;
}) {
  const v = {
    primary: "bg-forest-900 text-white hover:bg-forest-800 shadow-sm",
    energy: "bg-energy-500 text-white hover:bg-energy-600 shadow-sm",
    secondary: "bg-white text-ink ring-1 ring-line hover:bg-surface",
    danger: "bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50",
    ghost: "text-forest-700 hover:bg-forest-50",
  }[variant];
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${v} ${className}`}>
      {children}
    </button>
  );
}

export function Stat({ label, value, unit, sub, accent }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; accent?: "green" | "orange" }) {
  return (
    <Card className="relative overflow-hidden">
      {accent && <div className={`absolute inset-y-0 left-0 w-1 ${accent === "green" ? "bg-forest-500" : "bg-energy-500"}`} />}
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="num text-2xl font-semibold tracking-tight text-forest-950">{value}</span>
        {unit && <span className="text-xs font-medium text-muted">{unit}</span>}
      </div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <Card className="flex flex-col items-center justify-center py-14 text-center">
      <div className="mb-3 text-forest-300">{icon ?? <Lock size={28} />}</div>
      <div className="text-base font-semibold text-forest-950">{title}</div>
      {children && <div className="mt-2 max-w-md text-sm text-muted">{children}</div>}
    </Card>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>;
}

export function SyntheticNotice({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-energy-100 bg-energy-50 px-3.5 py-2.5 text-xs text-energy-600">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span><b>Synthetic demonstration data.</b> {text}</span>
    </div>
  );
}

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-lg bg-forest-950 p-3 font-mono text-[11px] leading-relaxed text-forest-100">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function Delta({ value, unit, d = 1, goodWhenNegative = true }: { value: number; unit?: string; d?: number; goodWhenNegative?: boolean }) {
  const good = goodWhenNegative ? value < 0 : value > 0;
  const neutral = Math.abs(value) < 1e-9;
  return (
    <span className={`num font-semibold ${neutral ? "text-muted" : good ? "text-forest-600" : "text-red-700"}`}>
      {value > 0 ? "+" : value < 0 ? "−" : "±"}{Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d })}{unit ? ` ${unit}` : ""}
    </span>
  );
}
