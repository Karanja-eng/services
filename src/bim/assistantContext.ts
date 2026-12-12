import type { BIMModel } from './engine/bim-contract';
import type { QuantityReport } from './QuantityEngine';
import type { AnalyticalModel } from './AnalyticalModelBuilder';
import type { ComplianceFinding } from './complianceEngine';

export interface ReadOnlyAssistantSnapshot {
  projectId: string;
  projectName: string;
  ncaProjectNumber: string;
  revision: string;
  storeyCount: number;
  elementCount: number;
  countsByKind: Record<string, number>;
  boqCurrency: string;
  boqGrandTotalKES: number;
  unquantifiedCount: number;
  structuralMemberCount: number;
  structuralSupportCount: number;
  complianceFindingCount: number;
  clashCount: number;
  unresolvedCount: number;
}

/**
 * R5 Deterministic Math: AI assistant receives ONLY pre-computed numbers
 * from BIMModel, QuantityEngine, AnalyticalModelBuilder, and ComplianceChecker.
 */
export function buildReadOnlyAssistantSnapshot(
  model: BIMModel,
  quantities: QuantityReport,
  findings: ComplianceFinding[],
  analytical: AnalyticalModel,
): ReadOnlyAssistantSnapshot {
  const countsByKind: Record<string, number> = {};
  for (const el of model.elements) {
    countsByKind[el.kind] = (countsByKind[el.kind] ?? 0) + 1;
  }

  return {
    projectId: model.id,
    projectName: model.meta.name || 'Untitled Project',
    ncaProjectNumber: model.meta.ncaProjectNumber || '',
    revision: model.meta.revision || 'A',
    storeyCount: model.storeys.length,
    elementCount: model.elements.length,
    countsByKind,
    boqCurrency: quantities.boq.currency,
    boqGrandTotalKES: quantities.boq.grand_total_KES,
    unquantifiedCount: quantities.unquantified.length,
    structuralMemberCount: analytical.members.length,
    structuralSupportCount: analytical.supports.length,
    complianceFindingCount: findings.length,
    clashCount: findings.filter((f) => f.category === 'clash').length,
    unresolvedCount: model.unresolved.length,
  };
}
