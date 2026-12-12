import type { Id } from './engine/bim-contract';
import type { CSMMBill, QuantityReport } from './QuantityEngine';

export const TRADE_BILL_COLORS: Record<CSMMBill, string> = {
  A: '#64748b', // Preliminaries - slate
  B: '#ef4444', // Demolitions - red
  C: '#a16207', // Earthworks - amber/brown
  D: '#3b82f6', // Concrete - blue
  E: '#f97316', // Masonry - orange
  F: '#854d0e', // Underpinning - dark amber
  G: '#78716c', // Rubble - stone
  H: '#334155', // Paving - charcoal
  J: '#16a34a', // Woodwork & Roof - green
  K: '#6366f1', // Steelwork - indigo
  L: '#06b6d4', // Glazing/Metalwork - cyan
  M: '#0284c7', // Plumbing - sky blue
  N: '#eab308', // Electrical - yellow
  P: '#ec4899', // Finishes - pink
};

export function buildTradeColorMap(report: QuantityReport): Map<Id, string> {
  const out = new Map<Id, string>();
  for (const [id, bill] of Object.entries(report.elementBills)) {
    out.set(id, TRADE_BILL_COLORS[bill] ?? '#94a3b8');
  }
  return out;
}
