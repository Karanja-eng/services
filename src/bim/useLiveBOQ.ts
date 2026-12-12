import { useCallback, useEffect, useMemo, useState } from 'react';
import { useProjectContext, useModelVersion, useSelection } from './ProjectContext';
import type { QuantityReport, QuantityRule } from './QuantityEngine';
import { exportBoqCsv } from './QuantityEngine';
import { buildTradeColorMap } from './tradeMode';
import type { BoqItem } from '../components/BIM/Dashboard/boqTypes';

export function useLiveBOQ(extraRules: QuantityRule[] = []) {
  const { scheduler, store } = useProjectContext();
  const version = useModelVersion();
  const [selection, setSelection] = useSelection();
  const [stale, setStale] = useState(false);

  useEffect(() => {
    return scheduler.subscribe(() => {
      setStale(scheduler.isStale('quantities:all'));
    });
  }, [scheduler]);

  const report: QuantityReport = useMemo(() => {
    const r = scheduler.getQuantities(extraRules);
    setStale(false);
    return r;
  }, [scheduler, version, extraRules]);

  const tradeColors = useMemo(() => buildTradeColorMap(report), [report]);

  const selectFromBoqItem = useCallback(
    (item: BoqItem) => {
      setSelection(item.entity_ids);
    },
    [setSelection],
  );

  const filteredLines = useMemo(() => {
    if (selection.length === 0) return report.lines;
    const sel = new Set(selection);
    return report.lines.filter((l) => l.sourceElementIds.some((id) => sel.has(id)));
  }, [report.lines, selection]);

  const downloadCsv = useCallback(() => {
    const csv = exportBoqCsv(report.boq);
    return csv;
  }, [report.boq]);

  return {
    report,
    boq: report.boq,
    lines: report.lines,
    filteredLines,
    unquantified: report.unquantified,
    tradeColors,
    stale,
    selectFromBoqItem,
    downloadCsv,
    store,
  };
}
