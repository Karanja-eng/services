import { describe, it, expect } from 'vitest';
import { diffModels } from '../revisions';
import { runComplianceAndClashes, createClashOverlayLayer } from '../complianceEngine';
import { exportLayoutPdfBytes } from '../layoutExport';
import { buildReadOnlyAssistantSnapshot } from '../assistantContext';
import { computeQuantities } from '../QuantityEngine';
import { buildAnalyticalModel } from '../AnalyticalModelBuilder';
import { generatePlanView } from '../engine/plan-view';
import { emptyModel } from '../engine/bim-store';
import type { BIMModel, DoorElement, WallElement } from '../engine/bim-contract';

const base = {
  name: '',
  discipline: 'architectural' as const,
  storeyId: 'storey_0',
  layer: 'A',
  material: 'blockwork',
  ifcClass: '',
  props: {},
  confidence: 1,
};

describe('Checkpoint C9: Revisions, Compliance/Clash, NCA PDF, Read-only AI Snapshot', () => {
  it('computes Rev A -> Rev B diff, runs compliance/clash + layer, exports NCA PDF, and builds read-only AI snapshot', () => {
    const w1: WallElement = {
      ...base,
      id: 'w1',
      kind: 'wall',
      path: [{ x: 0, y: 0 }, { x: 5, y: 0 }],
      closed: false,
      thickness: 0.2,
      height: 3.0,
      baseOffset: 0,
      justification: 'center',
      function: 'external',
      finishes: [],
    };
    const narrowDoor: DoorElement = {
      ...base,
      id: 'd_narrow',
      kind: 'door',
      hostWallId: 'w1',
      distance: 1.5,
      position: { x: 1.5, y: 0 },
      rotation: 0,
      width: 0.65, // < 0.75m triggers Kenya Building Code warning
      height: 2.1,
      sillHeight: 0,
      frameWidth: 0.05,
      frameDepth: 0.1,
      swingSide: 1,
      hinge: 'left',
      familyId: 'door.single',
      operation: 'single',
    };

    const revA: BIMModel = { ...emptyModel({ name: 'Kilimani Villa', ncaProjectNumber: 'NCA-2026-001' }), elements: [w1] };
    const revB: BIMModel = {
      ...revA,
      elements: [{ ...w1, thickness: 0.25 }, narrowDoor],
    };

    // 1. Rev A -> Rev B diff
    const diff = diffModels(revA, revB);
    expect(diff.added).toEqual(['d_narrow']);
    expect(diff.removed).toEqual([]);
    expect(diff.modified).toHaveLength(1);
    expect(diff.modified[0]!.changes.some((c) => c.field === 'thickness')).toBe(true);

    // 2. Compliance + Clash + CLASH layer
    const findings = runComplianceAndClashes(revB);
    expect(findings.some((f) => f.id === 'code_door_d_narrow')).toBe(true);
    const layer = createClashOverlayLayer(findings, revB, 'mode:clash', true);
    expect(layer.group.children.length).toBe(1);
    layer.dispose();

    // 3. Layout Sheet + NCA Title Block -> PDF bytes
    const plan = generatePlanView(revB, 'storey_0');
    const pdfBytes = exportLayoutPdfBytes(revB, {
      sheetNumber: 'A-101',
      title: 'Ground Floor Plan',
      views: [plan],
    });
    const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(header).toBe('%PDF-');

    // 4. Read-only AI assistant snapshot
    const qty = computeQuantities(revB);
    const am = buildAnalyticalModel(revB);
    const snap = buildReadOnlyAssistantSnapshot(revB, qty, findings, am);
    expect(snap.ncaProjectNumber).toBe('NCA-2026-001');
    expect(snap.boqGrandTotalKES).toBeGreaterThan(0);
    expect(snap.complianceFindingCount).toBe(findings.length);
  });
});
