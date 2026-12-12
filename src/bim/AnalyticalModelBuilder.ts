import type {
  BIMElement,
  BIMModel,
  BeamElement,
  ColumnElement,
  Id,
  SlabElement,
  SpaceElement,
  Vec3,
  WallElement,
} from './engine/bim-contract';
import { polyArea } from './engine/geom-poly';

export interface AnalyticalNode {
  id: string;
  x: number;
  y: number;
  z: number;
  storeyId: Id;
}

export interface AnalyticalMember {
  id: string;
  elementId: Id;
  kind: 'column' | 'beam';
  startNodeId: string;
  endNodeId: string;
  material: string;
  section: { shape: string; width: number; depth: number };
}

export interface AnalyticalPanel {
  id: string;
  elementId: Id;
  kind: 'slab' | 'wall';
  thickness: number;
  material: string;
  areaM2: number;
  storeyId: Id;
}

export interface AnalyticalSupport {
  nodeId: string;
  restraints: [boolean, boolean, boolean, boolean, boolean, boolean]; // ux, uy, uz, rx, ry, rz
}

export interface AnalyticalLoad {
  elementId: Id;
  loadCase: 'DL' | 'LL';
  intensityKNm2: number;
}

export interface AnalyticalModel {
  nodes: AnalyticalNode[];
  members: AnalyticalMember[];
  panels: AnalyticalPanel[];
  supports: AnalyticalSupport[];
  diaphragms: Array<{ storeyId: Id; elevation: number; nodeIds: string[] }>;
  loadCases: Array<{ id: string; name: string; factorDL: number; factorLL: number }>;
  loads: AnalyticalLoad[];
  elementToMemberIds: Record<Id, string[]>;
}

/** Editable BS 6399-1 / EN 1991-1-1 imposed loads (kN/m²). */
export const DEFAULT_IMPOSED_LOADS_KNM2: Record<string, number> = {
  residential: 1.5,
  bedroom: 1.5,
  living: 1.5,
  office: 2.5,
  corridor: 4.0,
  retail: 4.0,
  storage: 5.0,
  roof: 0.75,
  default: 2.0,
};

export function buildAnalyticalModel(
  model: BIMModel,
  opts: { tol?: number; imposedLoads?: Record<string, number> } = {},
): AnalyticalModel {
  const tol = opts.tol ?? 1e-3;
  const imposedTable = { ...DEFAULT_IMPOSED_LOADS_KNM2, ...(opts.imposedLoads ?? {}) };
  const storeyMap = new Map(model.storeys.map((s) => [s.id, s]));
  const lowestElev = model.storeys.length
    ? Math.min(...model.storeys.map((s) => s.elevation))
    : 0;

  const nodes: AnalyticalNode[] = [];
  const members: AnalyticalMember[] = [];
  const panels: AnalyticalPanel[] = [];
  const supports: AnalyticalSupport[] = [];
  const supportSet = new Set<string>();
  const elementToMemberIds: Record<Id, string[]> = {};

  const getOrCreateNode = (p: Vec3, storeyId: Id): string => {
    for (const n of nodes) {
      if (Math.abs(n.x - p.x) <= tol && Math.abs(n.y - p.y) <= tol && Math.abs(n.z - p.z) <= tol) {
        return n.id;
      }
    }
    const id = `N${nodes.length + 1}`;
    nodes.push({ id, x: p.x, y: p.y, z: p.z, storeyId });
    return id;
  };

  const addSupport = (nodeId: string) => {
    if (supportSet.has(nodeId)) return;
    supportSet.add(nodeId);
    supports.push({ nodeId, restraints: [true, true, true, true, true, true] });
  };

  for (const el of model.elements) {
    const st = storeyMap.get(el.storeyId);
    const baseZ = st?.elevation ?? 0;

    if (el.kind === 'column') {
      const c = el as ColumnElement;
      const z0 = baseZ + (c.baseOffset || 0);
      const z1 = z0 + (c.height || st?.height || 3.0);
      const n0 = getOrCreateNode({ x: c.position.x, y: c.position.y, z: z0 }, el.storeyId);
      const n1 = getOrCreateNode({ x: c.position.x, y: c.position.y, z: z1 }, el.storeyId);
      const mId = `M_${c.id}`;
      members.push({
        id: mId,
        elementId: c.id,
        kind: 'column',
        startNodeId: n0,
        endNodeId: n1,
        material: c.material || 'concrete',
        section: { shape: c.shape || 'rect', width: c.width || 0.3, depth: c.depth || 0.3 },
      });
      elementToMemberIds[c.id] = [mId];
      if (z0 <= lowestElev + 0.05) addSupport(n0);
    } else if (el.kind === 'beam') {
      const b = el as BeamElement;
      const z = baseZ + (b.topZ ?? b.elevation ?? st?.height ?? 3.0);
      const n0 = getOrCreateNode({ x: b.start.x, y: b.start.y, z }, el.storeyId);
      const n1 = getOrCreateNode({ x: b.end.x, y: b.end.y, z }, el.storeyId);
      const mId = `M_${b.id}`;
      members.push({
        id: mId,
        elementId: b.id,
        kind: 'beam',
        startNodeId: n0,
        endNodeId: n1,
        material: b.material || 'concrete',
        section: { shape: b.profile || 'rect', width: b.width || 0.2, depth: b.depth || 0.4 },
      });
      elementToMemberIds[b.id] = [mId];
    } else if (el.kind === 'slab') {
      const s = el as SlabElement;
      if (s.boundary.length >= 3) {
        const areaM2 = Math.abs(polyArea(s.boundary));
        panels.push({
          id: `P_${s.id}`,
          elementId: s.id,
          kind: 'slab',
          thickness: s.thickness || 0.15,
          material: s.material || 'concrete',
          areaM2,
          storeyId: s.storeyId,
        });
      }
    } else if (el.kind === 'wall' && ((el as WallElement).function === 'load_bearing' || (el as WallElement).function === 'retaining' || el.material === 'concrete')) {
      const w = el as WallElement;
      let len = 0;
      for (let i = 1; i < w.path.length; i++) {
        len += Math.hypot(w.path[i]!.x - w.path[i - 1]!.x, w.path[i]!.y - w.path[i - 1]!.y);
      }
      panels.push({
        id: `P_${w.id}`,
        elementId: w.id,
        kind: 'wall',
        thickness: w.thickness || 0.2,
        material: w.material || 'concrete',
        areaM2: len * (w.height || 3.0),
        storeyId: w.storeyId,
      });
    }
  }

  // Gravity loads from slabs + space categories
  const spaces = model.elements.filter((e): e is SpaceElement => e.kind === 'space');
  const loads: AnalyticalLoad[] = [];
  for (const p of panels) {
    if (p.kind !== 'slab') continue;
    const selfWeight = p.thickness * 24.0; // kN/m² for RC (24 kN/m³)
    const finishes = 1.5;
    loads.push({ elementId: p.elementId, loadCase: 'DL', intensityKNm2: Number((selfWeight + finishes).toFixed(2)) });

    const sp = spaces.find((s) => s.storeyId === p.storeyId);
    const cat = (sp?.category || sp?.label || 'default').toLowerCase();
    const ll = imposedTable[cat] ?? imposedTable.default ?? 2.0;
    loads.push({ elementId: p.elementId, loadCase: 'LL', intensityKNm2: ll });
  }

  // Storey diaphragms
  const diaphragms = model.storeys.map((st) => ({
    storeyId: st.id,
    elevation: st.elevation,
    nodeIds: nodes.filter((n) => n.storeyId === st.id).map((n) => n.id),
  }));

  return {
    nodes,
    members,
    panels,
    supports,
    diaphragms,
    loadCases: [
      { id: 'DL', name: 'Dead Load (Gk)', factorDL: 1.0, factorLL: 0.0 },
      { id: 'LL', name: 'Imposed Load (Qk)', factorDL: 0.0, factorLL: 1.0 },
      { id: 'ULS', name: 'ULS 1.4Gk + 1.6Qk', factorDL: 1.4, factorLL: 1.6 },
    ],
    loads,
    elementToMemberIds,
  };
}
