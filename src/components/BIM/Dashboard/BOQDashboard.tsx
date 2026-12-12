// BOQDashboard.tsx - Master QS dashboard: full-project BOQ from the BIM model, CSMM sections A-P, KES.
//
// Data comes from POST /api/bim/full-boq (full recalculation of the whole project).
// Storey / section filters run client-side on the unfiltered response; Excel and
// PDF exports are produced by the server from the same filters, so file and screen agree.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Download, FileText, RefreshCw, X } from "lucide-react";
import { getApiBase } from "../../../config/runtime";
import type { Boq, BoqSection } from "./boqTypes";
import { filterBoq, formatCompact, formatMoney, formatQty, niceTicks } from "./boqMath";

export interface BOQDashboardProps {
  projectId: string;
  /** "modal" is full-screen over the app; "tab" renders inline in a page. */
  mode?: "modal" | "tab";
  onClose?: () => void;
  /** Bearer token, e.g. from useAuth(). */
  token?: string | null;
  /** Defaults to getApiBase(). */
  apiBase?: string;
}

const BRAND = "#6B46C1"; // Fundi Studio purple
const money = (x: number) => formatMoney(x);

async function errorText(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail)) return body.detail.map((d: { msg?: string }) => d.msg).join("; ");
  } catch {
    /* not JSON */
  }
  return `Request failed (${res.status})`;
}

// ---------------------------------------------------------------- chart

interface Hover {
  code: string;
  x: number;
  y: number;
  flip: boolean; // show the tooltip to the left of the pointer
}

const ROW_H = 32;
const BAR_H = 18; // <= 24px, thin marks
const LEFT = 210;
const RIGHT = 84;
const W = 760;
const AXIS_H = 26;

function SectionCostChart({ sections, grand }: { sections: BoqSection[]; grand: number }) {
  const [hover, setHover] = useState<Hover | null>(null);
  const rows = sections.filter((s) => s.total_KES > 0);
  const max = Math.max(...rows.map((s) => s.total_KES), 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotW = W - LEFT - RIGHT;
  const x = (v: number) => LEFT + (v / top) * plotW;
  const H = rows.length * ROW_H + AXIS_H;
  const active = hover ? rows.find((s) => s.code === hover.code) : undefined;

  if (rows.length === 0) return null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto"
        role="list"
        aria-label={`Cost by CSMM section, total KES ${money(grand)}. ${rows
          .map((s) => `${s.code} ${s.title} ${formatCompact(s.total_KES)}`)
          .join(", ")}`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={0} y2={rows.length * ROW_H} className="stroke-[#e7e7e7] dark:stroke-[#303030]" strokeWidth={1} />
            <text x={x(t)} y={rows.length * ROW_H + 16} textAnchor="middle" fontSize={11} className="fill-[#666666] dark:fill-[#9c9c9c]" style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatCompact(t)}
            </text>
          </g>
        ))}
        <line x1={LEFT} x2={LEFT} y1={0} y2={rows.length * ROW_H} className="stroke-[#c2c2c2] dark:stroke-[#474747]" strokeWidth={1} />

        {rows.map((s, i) => {
          const y = i * ROW_H;
          const by = y + (ROW_H - BAR_H) / 2;
          const w = Math.max(x(s.total_KES) - LEFT, 2);
          const r = Math.min(4, w / 2, BAR_H / 2);
          // square at the baseline, 4px rounded at the data end
          const d = `M${LEFT},${by} H${LEFT + w - r} A${r},${r} 0 0 1 ${LEFT + w},${by + r} V${by + BAR_H - r} A${r},${r} 0 0 1 ${LEFT + w - r},${by + BAR_H} H${LEFT} Z`;
          const lit = hover?.code === s.code;
          return (
            <g
              key={s.code}
              tabIndex={0}
              role="listitem"
              aria-label={`${s.code} ${s.title}: KES ${money(s.total_KES)}, ${((s.total_KES / grand) * 100).toFixed(1)}% of total`}
              onPointerMove={(e) => {
                const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (box) setHover({ code: s.code, x: e.clientX - box.left, y: e.clientY - box.top, flip: e.clientX - box.left > box.width * 0.6 });
              }}
              onPointerLeave={() => setHover(null)}
              onFocus={(e) => {
                const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!box) return;
                const px = (x(s.total_KES) / W) * box.width; // viewBox units -> pixels
                setHover({ code: s.code, x: px, y: ((y + ROW_H) / H) * box.height, flip: px > box.width * 0.6 });
              }}
              onBlur={() => setHover(null)}
              className="outline-none focus-visible:[&>rect.focus]:stroke-amber-500"
            >
              <rect className="focus" x={0} y={y} width={W} height={ROW_H} fill="transparent" strokeWidth={2} />
              <text x={LEFT - 10} y={y + ROW_H / 2 + 4} textAnchor="end" fontSize={12} className="fill-[#191919] dark:fill-[#efefef]">
                <tspan fontWeight={600}>{s.code}</tspan>
                <tspan dx={6}>{s.title}</tspan>
              </text>
              <path d={d} className="fill-[#6B46C1] dark:fill-[#9F7AEA]" opacity={hover && !lit ? 0.6 : 1} />
              <text x={LEFT + w + 6} y={y + ROW_H / 2 + 4} fontSize={12} className="fill-[#191919] dark:fill-[#efefef]" style={{ fontVariantNumeric: "tabular-nums" }}>
                {formatCompact(s.total_KES)}
              </text>
            </g>
          );
        })}
      </svg>
      {active && hover && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-black/10 dark:border-white/10 bg-white dark:bg-[#111C38] px-3 py-2 shadow-lg text-xs"
          style={{ left: hover.x + (hover.flip ? -12 : 12), top: hover.y + 12, transform: hover.flip ? "translateX(-100%)" : undefined }}
        >
          <div className="text-[#666666] dark:text-[#9c9c9c]">
            {active.code} · {active.title}
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="inline-block h-0.5 w-3" style={{ background: BRAND }} />
            <span className="text-sm font-semibold text-[#191919] dark:text-[#efefef]">KES {money(active.total_KES)}</span>
          </div>
          <div className="text-[#666666] dark:text-[#9c9c9c]">{((active.total_KES / grand) * 100).toFixed(1)}% of total · {active.items.length} items</div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- chips

function Chip({ active, onClick, children, title }: { active: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
        active
          ? "bg-amber-500 text-slate-950 border-amber-500 font-semibold"
          : "bg-white dark:bg-[#111C38] text-gray-700 dark:text-gray-300 border-gray-300 dark:border-[#1E305C] hover:bg-gray-100 dark:hover:bg-[#1E305C]"
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- dashboard

export default function BOQDashboard({ projectId, mode = "modal", onClose, token, apiBase }: BOQDashboardProps) {
  const base = apiBase ?? getApiBase();
  const [boq, setBoq] = useState<Boq | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [storeys, setStoreys] = useState<string[]>([]);
  const [sections, setSections] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [showWarnings, setShowWarnings] = useState(false);

  const post = useCallback(
    (path: string, body: unknown, signal?: AbortSignal) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal,
      }),
    [base, token]
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await post("/api/bim/full-boq", { project_id: projectId }, signal);
        if (!res.ok) throw new Error(await errorText(res));
        setBoq((await res.json()) as Boq);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message || "Could not load the BOQ");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [post, projectId]
  );

  useEffect(() => {
    const ctl = new AbortController();
    setStoreys([]);
    setSections([]);
    load(ctl.signal);
    return () => ctl.abort();
  }, [load]);

  useEffect(() => {
    if (mode !== "modal" || !onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, onClose]);

  const view = useMemo(() => (boq ? filterBoq(boq, storeys, sections) : null), [boq, storeys, sections]);
  const populated = useMemo(() => (view ? view.sections.filter((s) => s.items.length > 0) : []), [view]);
  const sectionOptions = useMemo(() => (boq ? boq.sections.filter((s) => s.items.length > 0) : []), [boq]);

  const toggle = (list: string[], set: (v: string[]) => void, value: string) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const download = async (kind: "xlsx" | "pdf") => {
    setExporting(kind);
    try {
      const res = await post(`/api/bim/full-boq/export/${kind}`, {
        project_id: projectId,
        storeys: storeys.length ? storeys : null,
        sections: sections.length ? sections : null,
      });
      if (!res.ok) throw new Error(await errorText(res));
      const blob = await res.blob();
      const name = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `BOQ.${kind}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(`Export failed: ${(e as Error).message}`);
    } finally {
      setExporting(null);
    }
  };

  const card = "bg-white dark:bg-[#111C38] rounded-lg shadow-sm border border-gray-200 dark:border-[#1E305C]";

  const body = (
    <div className="space-y-4 p-4 md:p-6" aria-busy={loading}>
      {/* header */}
      <div className={`${card} p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4`}>
        <div>
          <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100">Master BOQ{boq ? ` — ${boq.project.name}` : ""}</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Full recalculation from the BIM model · CSMM sections A–P · KES
            {boq && ` · ${boq.rate_table.market} ${boq.rate_table.effective_year} rates (v${boq.rate_table.version})`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => load()}
            disabled={loading}
            className="px-3 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 disabled:opacity-50 text-sm font-medium flex items-center gap-1"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Recalculate
          </button>
          <button
            type="button"
            onClick={() => download("xlsx")}
            disabled={!boq || exporting !== null}
            className="px-3 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 text-sm font-medium flex items-center gap-1"
          >
            <Download className="h-4 w-4" />
            {exporting === "xlsx" ? "Preparing…" : "Excel"}
          </button>
          <button
            type="button"
            onClick={() => download("pdf")}
            disabled={!boq || exporting !== null}
            className="px-3 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 text-sm font-medium flex items-center gap-1"
          >
            <FileText className="h-4 w-4" />
            {exporting === "pdf" ? "Preparing…" : "PDF"}
          </button>
          {mode === "modal" && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close master BOQ"
              className="p-2 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-[#1E305C]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 dark:border-red-900 text-red-800 dark:text-red-200 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {!boq && loading && <div className={`${card} p-10 text-center text-gray-500`}>Calculating the project BOQ…</div>}

      {boq && view && (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* filters - one row above the content they scope */}
          <div className={`${card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 w-16">Storey</span>
              <Chip active={storeys.length === 0} onClick={() => setStoreys([])}>All</Chip>
              {boq.storeys.map((s) => (
                <Chip key={s} active={storeys.includes(s)} onClick={() => toggle(storeys, setStoreys, s)}>{s}</Chip>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 w-16">Section</span>
              <Chip active={sections.length === 0} onClick={() => setSections([])}>All</Chip>
              {sectionOptions.map((s) => (
                <Chip key={s.code} active={sections.includes(s.code)} onClick={() => toggle(sections, setSections, s.code)} title={s.title}>
                  {s.code} · {s.title}
                </Chip>
              ))}
            </div>
          </div>

          {/* grand total + chart */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className={`${card} p-5 flex flex-col justify-center`}>
              <div className="text-sm text-gray-600 dark:text-gray-400">
                Grand total{storeys.length || sections.length ? " (filtered)" : ""}
              </div>
              <div className="mt-1 text-4xl font-bold text-gray-900 dark:text-white">
                <span className="text-lg font-semibold mr-2 text-gray-500">KES</span>
                {money(view.grand_total_KES)}
              </div>
              <div className="mt-3 text-xs text-gray-500">
                {view.measured_entity_count} of {view.entity_count} model entities measured
                {view.preliminaries_pct > 0 && ` · preliminaries ${view.preliminaries_pct}% of works`}
              </div>
              {view.warnings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowWarnings((v) => !v)}
                  aria-expanded={showWarnings}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline self-start"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {view.warnings.length} {view.warnings.length === 1 ? "warning" : "warnings"}: some entities were not priced
                </button>
              )}
            </div>
            <div className={`${card} p-5 xl:col-span-2`}>
              <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">Cost by CSMM section (KES)</h3>
              {populated.length > 0 ? (
                <SectionCostChart sections={view.sections} grand={view.grand_total_KES} />
              ) : (
                <p className="text-sm text-gray-500 py-8 text-center">Nothing to chart for this selection.</p>
              )}
            </div>
          </div>

          {showWarnings && (
            <div className={`${card} p-4`}>
              <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">Entities not priced</h3>
              <ul className="text-sm text-gray-700 dark:text-gray-300 space-y-1 max-h-48 overflow-auto">
                {view.warnings.map((w, i) => (
                  <li key={i}>
                    {w.entity_id && <span className="font-mono text-xs mr-2">{w.entity_id}</span>}
                    {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* BOQ table */}
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr style={{ background: BRAND }} className="text-white">
                  {["Section", "Item", "Description", "Qty", "Unit", "Rate (KES)", "Amount (KES)"].map((h, i) => (
                    <th key={h} className={`p-3 font-semibold ${i >= 3 && i !== 4 ? "text-right" : "text-left"} ${i === 0 ? "w-20" : ""} ${i === 1 ? "w-20" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              {populated.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-gray-500">
                      No quantities measured{storeys.length || sections.length ? " for this selection" : " for this project yet"}.
                    </td>
                  </tr>
                </tbody>
              ) : (
                populated.map((s) => {
                  const closed = collapsed.has(s.code);
                  return (
                    <tbody key={s.code} className="border-t border-gray-200 dark:border-[#1E305C]">
                      <tr className="bg-purple-50 dark:bg-[#1E305C]">
                        <td colSpan={7} className="p-0">
                          <button
                            type="button"
                            aria-expanded={!closed}
                            onClick={() =>
                              setCollapsed((prev) => {
                                const next = new Set(prev);
                                next.has(s.code) ? next.delete(s.code) : next.add(s.code);
                                return next;
                              })
                            }
                            className="w-full flex items-center gap-2 px-3 py-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                          >
                            {closed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            {s.code} — {s.title}
                            <span className="ml-auto font-normal text-xs text-gray-500">{s.items.length} items</span>
                          </button>
                        </td>
                      </tr>
                      {!closed &&
                        s.items.map((i) => (
                          <tr key={i.ref} className="border-t border-gray-100 dark:border-[#1E305C]/60 hover:bg-gray-50 dark:hover:bg-[#1E305C]/40">
                            <td className="p-2 pl-3 font-mono text-xs text-gray-500">{s.code}</td>
                            <td className="p-2 font-mono text-xs">{i.ref}</td>
                            <td className="p-2 text-gray-800 dark:text-gray-200">
                              {i.description}
                              {i.storey !== "All" && (
                                <span className="ml-2 rounded bg-gray-100 dark:bg-[#1E305C] px-1.5 py-0.5 text-[10px] text-gray-600 dark:text-gray-300">{i.storey}</span>
                              )}
                            </td>
                            <td className="p-2 text-right tabular-nums">{formatQty(i.quantity)}</td>
                            <td className="p-2">{i.unit}</td>
                            <td className="p-2 text-right tabular-nums">{money(i.rate_KES)}</td>
                            <td className="p-2 text-right tabular-nums font-semibold">{money(i.amount_KES)}</td>
                          </tr>
                        ))}
                      <tr className="border-t border-gray-300 dark:border-[#2a3f73] bg-gray-50 dark:bg-[#16244a] font-semibold">
                        <td colSpan={6} className="p-2 pr-3 text-right">Section {s.code} total</td>
                        <td className="p-2 text-right tabular-nums">{money(s.total_KES)}</td>
                      </tr>
                    </tbody>
                  );
                })
              )}
              <tfoot>
                <tr className="font-bold text-white" style={{ background: BRAND }}>
                  <td colSpan={6} className="p-3 text-right text-base">GRAND TOTAL (KES)</td>
                  <td className="p-3 text-right text-base tabular-nums">{money(view.grand_total_KES)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="text-xs text-gray-500 px-1">{boq.rate_table.basis}</p>
        </div>
      )}
    </div>
  );

  if (mode === "tab") return <div>{body}</div>;
  return (
    <div className="fixed inset-0 z-50 bg-black/50" role="dialog" aria-modal="true" aria-label="Master BOQ">
      <div className="absolute inset-0 overflow-auto bg-gray-50 dark:bg-[#0B1430]">{body}</div>
    </div>
  );
}
