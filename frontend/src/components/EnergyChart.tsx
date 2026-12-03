import { Area, CartesianGrid, ComposedChart, Legend, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { HourPoint } from "../lib/api";
import { BAND_LABEL } from "../lib/format";

/** Hourly kWh: plan vs baseline on ONE axis; tariff bands as background shading. */
export default function EnergyChart({ plan, baseline, height = 260 }: { plan: HourPoint[]; baseline?: HourPoint[] | null; height?: number }) {
  const data = plan.map((p, i) => ({ hour: p.hour, plan: p.kwh, baseline: baseline?.[i]?.kwh, band: p.band, price: p.price }));
  const bands: { a: number; b: number; band: string }[] = [];
  for (const p of plan) {
    const last = bands[bands.length - 1];
    if (last && last.band === p.band && last.b === p.hour) last.b = p.hour + 1;
    else bands.push({ a: p.hour, b: p.hour + 1, band: p.band });
  }
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        {bands.filter((b) => b.band !== "SHOULDER").map((b, i) => (
          <ReferenceArea key={i} x1={b.a} x2={b.b} fill={b.band === "PEAK" ? "#f28c28" : "#7fd1a4"} fillOpacity={b.band === "PEAK" ? 0.16 : 0.14} strokeOpacity={0} ifOverflow="extendDomain" />
        ))}
        <CartesianGrid stroke="#e2e7e3" strokeDasharray="0" vertical={false} />
        <XAxis dataKey="hour" type="number" domain={[0, plan.length]} ticks={Array.from({ length: plan.length / 6 + 1 }, (_, i) => i * 6)}
          tick={{ fontSize: 11, fill: "#5d6b64" }} tickLine={false} axisLine={{ stroke: "#e2e7e3" }} unit="h" />
        <YAxis tick={{ fontSize: 11, fill: "#5d6b64" }} tickLine={false} axisLine={false} width={48} unit="" />
        <Tooltip cursor={{ stroke: "#14201b", strokeWidth: 1, strokeDasharray: "3 3" }}
          contentStyle={{ borderRadius: 10, border: "1px solid #e2e7e3", fontSize: 12 }}
          labelFormatter={(h, items) => {
            const row = items?.[0]?.payload as { band?: string; price?: number } | undefined;
            return `Hour ${h} · ${row?.band ? BAND_LABEL[row.band] : ""} ${row?.price ?? ""} JOD/kWh`;
          }}
          formatter={(v: number, name: string) => [`${v.toFixed(1)} kWh`, name]} />
        <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
        <Area type="stepAfter" dataKey="plan" name="Optimized plan" stroke="#0f3d2e" strokeWidth={2} fill="#0f3d2e" fillOpacity={0.08} dot={false} isAnimationActive={false} />
        {baseline && <Line type="stepAfter" dataKey="baseline" name="Baseline (EDD)" stroke="#8a8f8c" strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
