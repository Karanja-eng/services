/**
 * Fundi Studio — Steel & Materials Adapter for Structure Builder
 *
 * Reuses `SteelBIM_Core.jsx` (SECTIONS, MATERIALS, getSectionProfile),
 * `SteelBIM_Generators.jsx` (Pratt/Howe/Warren trusses, portals, towers, domes),
 * and `sectionLibraryData.js` (MATERIAL_COLORS) without duplicating geometry engines.
 */
import { SECTIONS, MATERIALS as STEEL_MATERIALS, getSectionProfile } from '../SteelDesign/SteelBIM_Core';
import {
  genPrattTruss,
  genHoweTruss,
  genWarrenTruss,
  genSymmetricPortal,
  genMultiSpanPortal,
} from '../SteelDesign/SteelBIM_Generators';
import { MATERIAL_COLORS } from '../Drawing_Components/Columns_Beams/sectionLibraryData';

export { SECTIONS, STEEL_MATERIALS, getSectionProfile, MATERIAL_COLORS };

export const STEEL_TEMPLATE_CATALOGUE = [
  {
    id: 'steel-pratt-truss',
    name: 'Pratt Roof Truss (12m)',
    system: 'Structural Steel (EC3 / BS 5950)',
    storeys: 1,
    generator: genPrattTruss,
    defaultConfig: { span: 12, panels: 6, pitch: 15, full: true },
  },
  {
    id: 'steel-howe-truss',
    name: 'Howe Roof Truss (15m)',
    system: 'Structural Steel (EC3 / BS 5950)',
    storeys: 1,
    generator: genHoweTruss,
    defaultConfig: { span: 15, panels: 6, pitch: 12 },
  },
  {
    id: 'steel-warren-truss',
    name: 'Warren Truss (18m)',
    system: 'Structural Steel (EC3 / BS 5950)',
    storeys: 1,
    generator: genWarrenTruss,
    defaultConfig: { span: 18, depth: 2, panels: 8 },
  },
  {
    id: 'steel-portal-single',
    name: 'Single-Bay Steel Portal Frame',
    system: 'Structural Steel Portal (EC3)',
    storeys: 1,
    generator: genSymmetricPortal,
    defaultConfig: { span: 18, eaveHeight: 6, pitch: 10, bays: 3, baySpacing: 6 },
  },
  {
    id: 'steel-portal-multi',
    name: 'Multi-Bay Steel Warehouse',
    system: 'Structural Steel Portal (EC3)',
    storeys: 1,
    generator: genMultiSpanPortal,
    defaultConfig: { span: 15, numSpans: 2, eaveHeight: 6, bays: 3, baySpacing: 6 },
  },
];

/**
 * Convert `SteelBIM_Generators` output (`{ members, connections }`) into
 * canonical Structure Builder `elements[]` (Z-up metres).
 */
export function generateSteelTemplateElements(templateId, overrideCfg = {}) {
  const tpl = STEEL_TEMPLATE_CATALOGUE.find((t) => t.id === templateId) || STEEL_TEMPLATE_CATALOGUE[0];
  const generated = tpl.generator({ ...tpl.defaultConfig, ...overrideCfg });
  const members = generated?.members || [];

  // Shift Z so the lowest point rests at z = 0
  let minZ = 0;
  for (const m of members) {
    minZ = Math.min(minZ, Number(m.start?.z || 0), Number(m.end?.z || 0));
  }
  const zShift = minZ < 0 ? -minZ : 0;

  const elements = members.map((m, idx) => {
    const sec = SECTIONS[m.section] || {};
    const widthM = ((sec.bf || sec.b || sec.od || sec.a || 150) / 1000);
    const depthM = ((sec.d || sec.od || sec.b || 200) / 1000);
    const isCol = m.role === 'column' || m.role === 'leg';
    const sx = Number(m.start?.x || 0);
    const sy = Number(m.start?.y || 0);
    const sz = Number(m.start?.z || 0) + zShift;
    const ex = Number(m.end?.x || 0);
    const ey = Number(m.end?.y || 0);
    const ez = Number(m.end?.z || 0) + zShift;

    if (Math.hypot(ex - sx, ey - sy, ez - sz) < 0.001) return null;

    if ((isCol || Math.abs(ez - sz) >= 0.01) && Math.abs(sx - ex) < 0.01 && Math.abs(sy - ey) < 0.01) {
      return {
        id: m.label || `SC${idx + 1}`,
        type: 'column',
        layer: 'Floor 1',
        position: { x: sx, y: sy, z: Math.min(sz, ez) },
        properties: {
          width: widthM,
          depth: depthM,
          height: Math.max(0.5, Math.abs(ez - sz)),
          material: m.material || 'S355',
          section: m.section || 'UC 203x203x46',
          role: m.role,
        },
      };
    }

    return {
      id: m.label || `SB${idx + 1}`,
      type: 'beam',
      layer: 'Floor 1',
      position: {
        start: { x: sx, y: sy, z: sz },
        end: { x: ex, y: ey, z: ez },
      },
      properties: {
        width: widthM,
        depth: depthM,
        material: m.material || 'S355',
        section: m.section || 'UB 254x146x37',
        role: m.role,
      },
    };
  }).filter(Boolean);

  return {
    elements,
    connections: generated?.connections || [],
    metadata: generated?.metadata || { name: tpl.name },
  };
}
