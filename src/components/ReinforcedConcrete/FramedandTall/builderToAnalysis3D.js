/**
 * 3D Frame Analytical Compiler: Framed & Tall Builder -> OpenSees 3D Input Contract.
 *
 * Transforms visual/geometric building elements from `InteractiveStructureBuilder`
 * (columns, beams, slabs, walls, storeys) into an explicit 3D space frame satisfying
 * the strict mathematical contract required by OpenSees 3D (`analysis3d.py`).
 *
 * Key Operations:
 * 1. Spatial Node Clustering: Snaps member endpoints within a tolerance (20 mm) so
 *    beams and columns share topological junction nodes across floors and bays.
 * 2. Material Derivation: Maps concrete grades (C20-C50) and steel to explicit E and G.
 * 3. Section Constants: Calculates gross A, Iy, Iz, J and orientation vector vecxz.
 * 4. Boundary Restraints: Automatically grounds bottom-most column nodes with 6-DOF fixed supports.
 * 5. Slab Load Takedown: Discretizes slab area loads (kN/m^2) and beam self-weights/line loads
 *    into equivalent nodal forces (fz in N), bypassing the 3D distributed load restriction.
 */

export const CONCRETE_GRADES = {
  C20: { fck: 20, E: 30.0e9, nu: 0.2, density: 25000 },
  'C20/25': { fck: 20, E: 30.0e9, nu: 0.2, density: 25000 },
  C25: { fck: 25, E: 31.5e9, nu: 0.2, density: 25000 },
  'C25/30': { fck: 25, E: 31.5e9, nu: 0.2, density: 25000 },
  C30: { fck: 30, E: 33.0e9, nu: 0.2, density: 25000 },
  'C30/37': { fck: 30, E: 33.0e9, nu: 0.2, density: 25000 },
  C35: { fck: 35, E: 34.0e9, nu: 0.2, density: 25000 },
  'C35/45': { fck: 35, E: 34.0e9, nu: 0.2, density: 25000 },
  C40: { fck: 40, E: 35.0e9, nu: 0.2, density: 25000 },
  'C40/50': { fck: 40, E: 35.0e9, nu: 0.2, density: 25000 },
  C50: { fck: 50, E: 37.0e9, nu: 0.2, density: 25000 },
  Steel: { fck: 355, E: 210.0e9, nu: 0.3, density: 78500 },
  S275: { fck: 275, E: 210.0e9, nu: 0.3, density: 78500 },
  S355: { fck: 355, E: 210.0e9, nu: 0.3, density: 78500 },
};

export const DEFAULT_CONCRETE = CONCRETE_GRADES['C30'];

/**
 * Resolve material elastic properties (E in Pa, G in Pa) from concrete grade or overrides.
 */
export function resolveMaterialProperties(materialGrade, overrides = {}) {
  const cleanGrade = String(materialGrade || '').trim();
  const base = CONCRETE_GRADES[cleanGrade] || DEFAULT_CONCRETE;

  const E = Number(overrides.E) || base.E;
  const nu = Number(overrides.nu) || base.nu || 0.2;
  const G = Number(overrides.G) || E / (2 * (1 + nu));
  const density = Number(overrides.density) || base.density || 25000;

  return { E, G, nu, density };
}

/**
 * Rectangular torsional constant (St. Venant approximation for b x d rectangle).
 */
export function rectangularTorsionJ(width, depth) {
  const b = Math.min(width, depth);
  const h = Math.max(width, depth);
  if (b <= 0 || h <= 0) return 1e-6;
  return (Math.pow(b, 3) * h / 3.0) * (1.0 - 0.63 * (b / h) * (1.0 - Math.pow(b, 4) / (12.0 * Math.pow(h, 4))));
}

/**
 * Spatial node clustering index.
 */
class SpatialNodeRegistry {
  constructor(tolerance = 0.02) {
    this.tolerance = tolerance;
    this.nodes = [];
    this.tagCounter = 1;
  }

  getOrAddNode(x, y, z, canonicalHint = null) {
    const rx = Math.round(x * 1000) / 1000;
    const ry = Math.round(y * 1000) / 1000;
    const rz = Math.round(z * 1000) / 1000;

    for (const node of this.nodes) {
      const dist = Math.hypot(node.x - rx, node.y - ry, node.z - rz);
      if (dist <= this.tolerance) {
        return node;
      }
    }

    const tag = this.tagCounter++;
    const canonicalId = canonicalHint || `node-${tag}#${rx}_${ry}_${rz}`;
    const newNode = {
      tag,
      id: canonicalId,
      canonical_id: canonicalId,
      x: rx,
      y: ry,
      z: rz,
    };
    this.nodes.push(newNode);
    return newNode;
  }
}

/**
 * Compile builder elements into an explicit 3D OpenSees analytical input model.
 *
 * @param {object} options
 * @param {Array} options.elements         StructuralElement[] from builder
 * @param {Array<string>} [options.layers] Storey layer names
 * @param {number} [options.slabLoad]      Floor slab surface load (kN/m^2), default 5.0
 * @param {number} [options.floorHeight]   Default storey height in meters, default 3.5
 * @param {string} [options.defaultGrade]  Default material grade, default 'C30'
 * @param {string} [options.caseId]        Load case id, default 'gravity'
 * @returns {object} { analyticalPayload, canonicalModel, summary }
 */
export function builderToAnalysis3D({
  elements = [],
  layers = [],
  slabLoad = 5.0, // kN/m^2
  floorHeight = 3.5,
  defaultGrade = 'C30',
  caseId = 'gravity',
} = {}) {
  const nodeRegistry = new SpatialNodeRegistry(0.02);
  const members = [];
  const warnings = [];
  const skipped = [];
  let memberTagCounter = 1;

  const getStoreyElevation = (layerName) => {
    if (!layerName) return 0;
    const level = parseInt(String(layerName).replace(/[^0-9]/g, ''), 10);
    return Number.isFinite(level) && level > 0 ? (level - 1) * floorHeight : 0;
  };

  // 1. Process Columns and Beams
  for (const el of elements) {
    if (!el || !el.id || el.type === 'void') continue;

    const storeyElev = getStoreyElevation(el.layer);
    const materialGrade = el.properties?.material || defaultGrade;
    const { E, G, density } = resolveMaterialProperties(materialGrade);

    if (el.type === 'column') {
      const pos = el.position || {};
      const x = Number(pos.x) || 0;
      const y = Number(pos.y) || 0;
      const zBase = pos.z !== undefined && !isNaN(pos.z) ? Number(pos.z) : storeyElev;
      const h = Number(el.properties?.height) || floorHeight;
      const width = Number(el.properties?.width) || 0.45; // m (along X)
      const depth = Number(el.properties?.depth) || 0.45; // m (along Y)

      if (h <= 0 || width <= 0 || depth <= 0) {
        skipped.push({ id: el.id, reason: 'column has non-positive dimensions' });
        continue;
      }

      const startNode = nodeRegistry.getOrAddNode(x, y, zBase, `${el.id}#start`);
      const endNode = nodeRegistry.getOrAddNode(x, y, zBase + h, `${el.id}#end`);

      const A = width * depth;
      // Strong/weak axes: local x is along column height (+Z)
      // vecxz points along +Y:
      // local z = Y, local y = X
      const Iy = (width * Math.pow(depth, 3)) / 12.0;
      const Iz = (depth * Math.pow(width, 3)) / 12.0;
      const J = rectangularTorsionJ(width, depth);

      members.push({
        tag: memberTagCounter++,
        id: el.id,
        canonical_id: el.id,
        i: startNode.tag,
        j: endNode.tag,
        E,
        A,
        Iy,
        Iz,
        J,
        G,
        vecxz: [0.0, 1.0, 0.0], // Perpendicular to column +Z axis
        section: `COL-${Math.round(width * 1000)}x${Math.round(depth * 1000)}`,
        element_type: 'column',
        length: h,
        selfWeightN: A * h * density,
      });
      continue;
    }

    if (el.type === 'beam' || el.type === 'wall') {
      const s = el.position?.start || el.position || {};
      const e = el.position?.end || el.position || {};
      const zBeam = s.z !== undefined && !isNaN(s.z) ? Number(s.z) : (storeyElev + floorHeight);

      const x0 = Number(s.x) || 0;
      const y0 = Number(s.y) || 0;
      const x1 = Number(e.x) || 0;
      const y1 = Number(e.y) || 0;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const length = Math.hypot(dx, dy);

      if (length <= 0.001) {
        skipped.push({ id: el.id, reason: `${el.type} has zero length` });
        continue;
      }

      const width = Number(el.type === 'wall' ? el.properties?.thickness : el.properties?.width) || 0.3;
      const depth = Number(el.type === 'wall' ? (el.properties?.height || el.properties?.depth) : el.properties?.depth) || 0.6;

      const startNode = nodeRegistry.getOrAddNode(x0, y0, zBeam, `${el.id}#start`);
      const endNode = nodeRegistry.getOrAddNode(x1, y1, zBeam, `${el.id}#end`);

      const A = width * depth;
      // Horizontal beam: local x is along beam axis, vecxz is global +Z (0, 0, 1)
      // Local z is vertical (+Z), local y is transverse horizontal
      // Bending about local y (vertical deflection under gravity) uses depth^3
      const Iy = (width * Math.pow(depth, 3)) / 12.0; // Major axis
      const Iz = (depth * Math.pow(width, 3)) / 12.0; // Minor axis
      const J = rectangularTorsionJ(width, depth);

      // Explicit vecxz: [0, 0, 1] for horizontal beam
      const vecxz = [0.0, 0.0, 1.0];

      members.push({
        tag: memberTagCounter++,
        id: el.id,
        canonical_id: el.id,
        i: startNode.tag,
        j: endNode.tag,
        E,
        A,
        Iy,
        Iz,
        J,
        G,
        vecxz,
        section: `${el.type.toUpperCase()}-${Math.round(width * 1000)}x${Math.round(depth * 1000)}`,
        element_type: el.type,
        length,
        selfWeightN: A * length * density,
        assignedLoadNPerM: (Number(el.properties?.load) || 0) * 1000, // Convert kN/m to N/m
      });
      continue;
    }
  }

  if (nodeRegistry.nodes.length === 0 || members.length === 0) {
    return {
      ok: false,
      error: 'No valid structural members (columns or beams) found to build a 3D model.',
      skipped,
    };
  }

  // 2. Identify Base Nodes and Formulate 6-DOF Supports
  let minZ = Infinity;
  for (const n of nodeRegistry.nodes) {
    if (n.z < minZ) minZ = n.z;
  }

  const supports = [];
  const baseNodeTags = new Set();

  for (const n of nodeRegistry.nodes) {
    if (Math.abs(n.z - minZ) <= 0.05) {
      supports.push({
        node: n.tag,
        ux: true,
        uy: true,
        uz: true,
        rx: true,
        ry: true,
        rz: true,
      });
      baseNodeTags.add(n.tag);
    }
  }

  if (supports.length === 0) {
    // Fallback: restrain the lowest node
    const lowest = nodeRegistry.nodes.reduce((min, n) => (n.z < min.z ? n : min), nodeRegistry.nodes[0]);
    supports.push({
      node: lowest.tag,
      ux: true, uy: true, uz: true, rx: true, ry: true, rz: true,
    });
    baseNodeTags.add(lowest.tag);
  }

  // 3. Load Takedown: Nodal Loads from Beams & Slabs
  const nodalLoadsMap = new Map(); // nodeTag -> { fx, fy, fz, mx, my, mz }

  const addNodalForce = (nodeTag, fx = 0, fy = 0, fz = 0) => {
    if (!nodalLoadsMap.has(nodeTag)) {
      nodalLoadsMap.set(nodeTag, { fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0 });
    }
    const curr = nodalLoadsMap.get(nodeTag);
    curr.fx += fx;
    curr.fy += fy;
    curr.fz += fz;
  };

  // Beam self-weight and line load takedown
  for (const m of members) {
    const totalBeamLoadN = (m.selfWeightN || 0) + (m.assignedLoadNPerM || 0) * m.length;
    if (totalBeamLoadN > 0) {
      const halfLoad = totalBeamLoadN / 2.0;
      addNodalForce(m.i, 0, 0, -halfLoad);
      addNodalForce(m.j, 0, 0, -halfLoad);
    }
  }

  // Slab area load takedown (tributary distribution to slab bounding corners / column nodes)
  for (const el of elements) {
    if (el.type !== 'slab') continue;

    const storeyElev = getStoreyElevation(el.layer);
    const pos = el.position || {};
    const x = Number(pos.x) || 0;
    const y = Number(pos.y) || 0;
    const z = pos.z !== undefined && !isNaN(pos.z) ? Number(pos.z) : (storeyElev + floorHeight);

    const w = Number(el.properties?.width) || 5.0; // m
    const d = Number(el.properties?.depth) || 5.0; // m
    const t = Number(el.properties?.thickness) || 0.15; // m

    const slabPressureKPa = Number(el.properties?.load) || slabLoad || 5.0; // kN/m^2
    const totalPressureNPerM2 = slabPressureKPa * 1000 + (t * 25000); // include self-weight (25 kN/m^3)
    const totalSlabLoadN = w * d * totalPressureNPerM2;

    // Distribute total slab load to 4 corners
    const cornerNodes = [
      nodeRegistry.getOrAddNode(x, y, z),
      nodeRegistry.getOrAddNode(x + w, y, z),
      nodeRegistry.getOrAddNode(x + w, y + d, z),
      nodeRegistry.getOrAddNode(x, y + d, z),
    ];

    const share = totalSlabLoadN / 4.0;
    for (const corner of cornerNodes) {
      addNodalForce(corner.tag, 0, 0, -share);
    }
  }

  // Ensure at least one load exists (if frame is completely unloaded, apply nominal test load)
  if (nodalLoadsMap.size === 0) {
    const topNode = nodeRegistry.nodes.reduce((max, n) => (n.z > max.z ? n : max), nodeRegistry.nodes[0]);
    addNodalForce(topNode.tag, 0, 0, -10000); // 10 kN nominal
  }

  const loads = [];
  for (const [tag, force] of nodalLoadsMap.entries()) {
    if (Math.abs(force.fx) > 1e-4 || Math.abs(force.fy) > 1e-4 || Math.abs(force.fz) > 1e-4) {
      loads.push({
        node: tag,
        fx: force.fx,
        fy: force.fy,
        fz: force.fz,
        mx: force.mx,
        my: force.my,
        mz: force.mz,
      });
    }
  }

  // Prepare standard payload for `analysis3d.py` / `POST /api/cad-ifc/analysis`
  const analyticalPayload = {
    dimensions: 3,
    model_id: 'tall-building-3d',
    case_id: caseId,
    description: `3D Space Frame Analysis (${caseId})`,
    nodes: nodeRegistry.nodes.map((n) => ({
      tag: n.tag,
      id: n.id,
      canonical_id: n.id,
      x: n.x,
      y: n.y,
      z: n.z,
    })),
    members: members.map((m) => ({
      tag: m.tag,
      id: m.id,
      canonical_id: m.id,
      i: m.i,
      j: m.j,
      E: m.E,
      A: m.A,
      Iy: m.Iy,
      Iz: m.Iz,
      J: m.J,
      G: m.G,
      vecxz: m.vecxz,
      section: m.section,
    })),
    supports,
    loads,
    analysis: {
      type: 'static',
      integrator: 'LoadControl',
      algorithm: 'Linear',
    },
  };

  // Also build canonical model representation for UI rendering in Structure3DView
  const canonicalModel = {
    schema_version: 'fundi.canonical/1',
    model_id: analyticalPayload.model_id,
    dimensions: 3,
    elements: members.map((m) => {
      const nodeI = nodeRegistry.nodes.find((n) => n.tag === m.i);
      const nodeJ = nodeRegistry.nodes.find((n) => n.tag === m.j);
      const isColumn = m.element_type === 'column';
      return {
        id: m.id,
        element_type: m.element_type,
        ifc_class: isColumn ? 'IfcColumn' : 'IfcBeam',
        axis: isColumn ? 'z' : 'x',
        dimensions: isColumn
          ? { width_x: Math.sqrt(m.A), depth_y: Math.sqrt(m.A), height_z: m.length }
          : { length_x: m.length, width_y: 0.3, height_z: 0.6 },
        placement: {
          x: (nodeI.x + nodeJ.x) / 2,
          y: (nodeI.y + nodeJ.y) / 2,
          z: (nodeI.z + nodeJ.z) / 2,
        },
        warnings: [],
      };
    }),
  };

  return {
    ok: true,
    analyticalPayload,
    canonicalModel,
    summary: {
      nodeCount: nodeRegistry.nodes.length,
      memberCount: members.length,
      supportCount: supports.length,
      loadCount: loads.length,
      skipped,
      warnings,
    },
  };
}

export default builderToAnalysis3D;
