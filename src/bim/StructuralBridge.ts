import type { BIMElement, BIMModel, Command, Id, PropValue } from './engine/bim-contract';
import { Commands } from './engine/bim-store';

export interface StructuralDesignResult {
  elementId: Id;
  utilization: number; // e.g. 0.0 - 1.0+
  status: 'pass' | 'fail' | 'warning';
  steelKg?: number;
  width?: number;
  depth?: number;
  rebarSummary?: string;
  maxDeflectionMm?: number;
  soilParamSetId?: Id;
  soilParamSetVersion?: string;
  soilSource?: 'site' | 'manual';
}

export function applyDesignResultsCommand(
  results: StructuralDesignResult[],
  model: BIMModel,
  modelVersion: number,
  label = 'Apply structural design results',
): Command {
  const byId = new Map(model.elements.map((e) => [e.id, e]));
  const patches: Array<{ id: Id; patch: Partial<BIMElement> }> = [];

  for (const r of results) {
    const el = byId.get(r.elementId);
    if (!el) continue;
    const designProp: Record<string, PropValue> = {
      utilization: r.utilization,
      status: r.status,
      modelVersion,
      stale: false,
      ...(r.steelKg !== undefined ? { steelKg: r.steelKg } : {}),
      ...(r.rebarSummary !== undefined ? { rebarSummary: r.rebarSummary } : {}),
      ...(r.maxDeflectionMm !== undefined ? { maxDeflectionMm: r.maxDeflectionMm } : {}),
      ...(r.soilParamSetId !== undefined ? { soilParamSetId: r.soilParamSetId } : {}),
      ...(r.soilParamSetVersion !== undefined ? { soilParamSetVersion: r.soilParamSetVersion } : {}),
      ...(r.soilSource !== undefined ? { soilSource: r.soilSource } : {}),
    };
    const patch: Record<string, unknown> = {
      props: { ...el.props, design: designProp },
    };
    if (r.width !== undefined && (el.kind === 'column' || el.kind === 'beam')) {
      patch.width = r.width;
    }
    if (r.depth !== undefined && (el.kind === 'column' || el.kind === 'beam')) {
      patch.depth = r.depth;
    }
    patches.push({ id: el.id, patch: patch as Partial<BIMElement> });
  }

  return Commands.updateElements(patches, label);
}

export function isElementDesignStale(
  el: BIMElement,
  currentModelVersion: number,
  currentModel?: BIMModel,
): boolean {
  const d = el.props?.design as Record<string, unknown> | undefined;
  if (!d) return false;
  if (d.stale === true) return true;
  if (typeof d.modelVersion === 'number' && d.modelVersion !== currentModelVersion) return true;
  if (currentModel && typeof d.soilParamSetId === 'string') {
    const ps = currentModel.site?.geotech?.paramSets?.find((p) => p.id === d.soilParamSetId);
    if (!ps || ps.version !== d.soilParamSetVersion) return true;
  }
  return false;
}

export function getDesignSummary(el: BIMElement): StructuralDesignResult | null {
  const d = el.props?.design as Record<string, unknown> | undefined;
  if (!d || typeof d.utilization !== 'number') return null;
  return {
    elementId: el.id,
    utilization: d.utilization,
    status: (d.status as StructuralDesignResult['status']) ?? 'pass',
    steelKg: typeof d.steelKg === 'number' ? d.steelKg : undefined,
    rebarSummary: typeof d.rebarSummary === 'string' ? d.rebarSummary : undefined,
    maxDeflectionMm: typeof d.maxDeflectionMm === 'number' ? d.maxDeflectionMm : undefined,
  };
}
