import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Plus, Save, Trash2, Upload } from "lucide-react";
import { data } from "../data/service";
import { tr } from "../i18n/core";
import { useT } from "../i18n/I18nProvider";
import { useAsync } from "../lib/hooks";
import { useSettings } from "../lib/settings";
import { notifyPlansChanged } from "../components/Shell";
import { BAND_LABEL } from "../lib/format";
import type { Dataset, DatasetCreated } from "../../lib/api";
import { Badge, Button, EmptyState, ErrorState, Field, PageHeader, PageSkeleton, Panel, cx, inputCls } from "../components/ui";

type Order = Dataset["orders"][number];
const cell = cx(inputCls, "h-9 px-2");
/** An emptied number field stays empty (null) so the server reports it as missing; it must never become 0 silently. */
const num = (s: string) => (s.trim() === "" ? null : Number(s)) as number;

function Outcome({ created, error }: { created: DatasetCreated | null; error: string | null }) {
  if (error) return (
    <div role="alert" data-testid="data-errors" className="rounded-xl border border-bad/40 bg-bad/[.06] px-4 py-3">
      <div className="text-[13px] font-medium text-bad">{tr("Not saved. Please correct the following:")}</div>
      <ul dir="ltr" className="mt-1.5 list-disc space-y-1 ps-4 text-xs text-soft">{error.split("\n").map((l, i) => <li key={i}>{l}</li>)}</ul>
    </div>
  );
  if (!created) return null;
  return (
    <div role="status" data-testid="data-saved" className="rounded-xl border border-good/30 bg-good/[.05] px-4 py-3">
      <div className="text-[13px] font-medium text-good">{tr("Saved as {id}. Every page now uses this data.", { id: created.dataset.id })}</div>
      {created.warnings.length > 0 && <ul dir="ltr" className="mt-1.5 list-disc space-y-1 ps-4 text-xs text-amber">{created.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      <Link to="/optimization" className="mt-2 inline-block text-xs text-lime underline">{tr("Run an optimization with it")}</Link>
    </div>
  );
}

/** `source` is the saved data set; edits live in a copy until the server has checked and stored them as a new one. */
function Editor({ source, onSaved }: { source: Dataset; onSaved: (c: DatasetCreated) => void }) {
  const { settings } = useSettings();
  const [d, setD] = useState<Dataset>(() => structuredClone(source));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = (p: Partial<Dataset["info"]>) => setD({ ...d, info: { ...d.info, ...p } });
  const order = (i: number, p: Partial<Order>) => setD({ ...d, orders: d.orders.map((o, j) => (j === i ? { ...o, ...p } : o)) });
  const add = () => {
    let n = d.orders.length + 1;
    while (d.orders.some((o) => o.id === `SO-NEW-${n}`)) n++;
    setD({ ...d, orders: [...d.orders, { id: `SO-NEW-${n}`, product_id: d.products[0]?.id ?? "", customer: "Customer", quantity_units: 10000, release_hour: 0, due_hour: d.info.horizon_hours, priority: "NORMAL" }] });
  };
  async function save() {
    setBusy(true); setError(null);
    try { onSaved(await data.factoryData!.save(d, settings.reviewer.trim() || "planner")); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const text = (id: string, label: string, value: string | null, on: (v: string) => void) => <Field label={label} htmlFor={id}><input id={id} className={inputCls} value={value ?? ""} onChange={(e) => on(e.target.value)} /></Field>;
  return (
    <div className="space-y-5">
      <Panel index="02" title={tr("Plant and planning horizon")}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {text("fd-name", tr("Factory name"), d.info.name, (v) => info({ name: v }))}
          <Field label={tr("Horizon start (plant time)")} htmlFor="fd-start"><input id="fd-start" type="datetime-local" className={inputCls} value={d.info.horizon_start.slice(0, 16)} onChange={(e) => info({ horizon_start: e.target.value })} /></Field>
          {text("fd-country", tr("Country code (3 letters, for grid CO2e)"), d.info.country_code, (v) => info({ country_code: v.trim().toUpperCase() || null }))}
          <Field label={tr("Latitude (for weather)")} htmlFor="fd-lat"><input id="fd-lat" type="number" step="any" className={inputCls} value={d.info.latitude ?? ""} onChange={(e) => info({ latitude: num(e.target.value) })} /></Field>
          <Field label={tr("Longitude (for weather)")} htmlFor="fd-lon"><input id="fd-lon" type="number" step="any" className={inputCls} value={d.info.longitude ?? ""} onChange={(e) => info({ longitude: num(e.target.value) })} /></Field>
        </div>
      </Panel>
      <Panel index="03" title={tr("Orders")} subtitle={tr("Hours count from the horizon start")} actions={<Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={add}>{tr("Add order")}</Button>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm" data-testid="orders">
            <thead><tr className="text-start text-[11px] uppercase tracking-wider text-faint">
              {[tr("Order"), tr("Product"), tr("Customer"), tr("Quantity"), tr("Release hour"), tr("Due hour"), tr("Priority")].map((h) => <th key={h} className="pb-2 pe-2 font-medium">{h}</th>)}<th />
            </tr></thead>
            <tbody>
              {d.orders.map((o, i) => {
                const name = (f: string) => `${f} ${i + 1}`;
                return (
                  <tr key={i}>
                    <td className="pb-2 pe-2"><input aria-label={name(tr("Order"))} className={cell} value={o.id} onChange={(e) => order(i, { id: e.target.value })} /></td>
                    <td className="pb-2 pe-2"><select aria-label={name(tr("Product"))} className={cx(cell, "min-w-[150px]")} value={o.product_id} onChange={(e) => order(i, { product_id: e.target.value })}>{d.products.map((p) => <option key={p.id}>{p.id}</option>)}</select></td>
                    <td className="pb-2 pe-2"><input aria-label={name(tr("Customer"))} className={cell} value={o.customer} onChange={(e) => order(i, { customer: e.target.value })} /></td>
                    <td className="pb-2 pe-2"><input aria-label={name(tr("Quantity"))} type="number" className={cell} value={o.quantity_units ?? ""} onChange={(e) => order(i, { quantity_units: num(e.target.value) })} /></td>
                    <td className="pb-2 pe-2"><input aria-label={name(tr("Release hour"))} type="number" step="any" className={cell} value={o.release_hour ?? ""} onChange={(e) => order(i, { release_hour: num(e.target.value) })} /></td>
                    <td className="pb-2 pe-2"><input aria-label={name(tr("Due hour"))} type="number" step="any" className={cell} value={o.due_hour ?? ""} onChange={(e) => order(i, { due_hour: num(e.target.value) })} /></td>
                    <td className="pb-2 pe-2"><select aria-label={name(tr("Priority"))} className={cx(cell, "min-w-[110px]")} value={o.priority} onChange={(e) => order(i, { priority: e.target.value })}><option>NORMAL</option><option>HIGH</option></select></td>
                    <td className="pb-2"><Button size="sm" variant="ghost" aria-label={tr("Remove order {id}", { id: o.id })} onClick={() => setD({ ...d, orders: d.orders.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel index="04" title={tr("Electricity tariff")} subtitle={tr("JOD per kWh; clock hours")}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {d.tariff.map((t, i) => (
            <Field key={i} label={`${BAND_LABEL[t.band]} ${t.start_hour}:00–${t.end_hour}:00`} htmlFor={`fd-t${i}`}>
              <input id={`fd-t${i}`} type="number" step="any" className={inputCls} value={t.price_jod_per_kwh ?? ""} onChange={(e) => setD({ ...d, tariff: d.tariff.map((x, j) => (j === i ? { ...x, price_jod_per_kwh: num(e.target.value) } : x)) })} />
            </Field>
          ))}
        </div>
        <p className="mt-3 text-xs text-faint">{tr("Machines, products, routings, materials and maintenance are edited in the Excel workbook.")}</p>
      </Panel>
      <Outcome created={null} error={error} />
      <div className="flex gap-2">
        <Button variant="primary" loading={busy} onClick={save} icon={<Save className="h-4 w-4" />}>{tr("Check and save as new data")}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setD(structuredClone(source)); setError(null); }}>{tr("Undo changes")}</Button>
      </div>
    </div>
  );
}

export default function FactoryData() {
  useT();
  const fd = data.factoryData;
  const { settings } = useSettings();
  const file = useRef<HTMLInputElement>(null);
  const [created, setCreated] = useState<DatasetCreated | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const res = useAsync(async () => {
    if (!fd) return null;
    const list = await fd.list();
    if (!list.some((x) => x.id === fd.activeId()) && list[0]) fd.select(list[0].id);
    return { list, active: await fd.raw(fd.activeId()) };
  });
  const header = <PageHeader eyebrow={tr("Inputs")} title={tr("Factory data")} description={tr("Edit the orders here or import an Excel workbook. The server checks the data and stores it as a new data set; the original is never changed.")} />;
  if (!fd) return <div className="space-y-5">{header}<EmptyState title={tr("Only available with the API")} body={tr("This browser-only demo has no server to check and store factory data.")} /></div>;
  if (res.error) return <ErrorState message={res.error} onRetry={res.reload} />;
  if (!res.data) return <PageSkeleton />;

  const use = (id: string) => { fd.select(id); notifyPlansChanged(); res.reload(); };
  const saved = (c: DatasetCreated) => { setCreated(c); setError(null); use(c.dataset.id); window.scrollTo({ top: 0, behavior: "smooth" }); };
  async function upload(f: File | undefined) {
    if (!f) return;
    setBusy(true); setCreated(null); setError(null);
    try { saved(await fd!.importFile(f, settings.reviewer.trim() || "planner")); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); if (file.current) file.current.value = ""; }
  }
  const { list, active } = res.data;
  return (
    <div className="space-y-5">
      {header}
      <Panel index="01" title={tr("Data set in use")} actions={<Badge tone={active.info.is_synthetic ? "amber" : "lime"}>{tr(active.info.is_synthetic ? "Synthetic data" : "User-provided data")}</Badge>}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1">
            <Field label={tr("Data set")} htmlFor="fd-ds">
              <select id="fd-ds" className={inputCls} value={active.info.id} onChange={(e) => { setCreated(null); setError(null); use(e.target.value); }}>
                {list.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.id}</option>)}
              </select>
            </Field>
          </div>
          <a href={fd.workbookUrl(active.info.id)} download><Button icon={<Download className="h-4 w-4" />}>{tr("Download as Excel")}</Button></a>
          <input ref={file} type="file" accept=".xlsx" className="sr-only" aria-label={tr("Excel workbook to import")} onChange={(e) => upload(e.target.files?.[0])} />
          <Button variant="primary" loading={busy} onClick={() => file.current?.click()} icon={<Upload className="h-4 w-4" />}>{tr("Import Excel")}</Button>
        </div>
        <p className="mt-3 text-xs text-faint"><bdi>{list.find((x) => x.id === active.info.id)?.source}</bdi></p>
        {(created || error) && <div className="mt-4"><Outcome created={created} error={error} /></div>}
      </Panel>
      <Editor key={active.info.id} source={active} onSaved={saved} />
    </div>
  );
}
