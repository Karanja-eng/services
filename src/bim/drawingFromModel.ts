import type {
  BIMElement,
  BIMModel,
  BeamElement,
  ColumnElement,
  ProxyElement,
  RoofElement,
  SlabElement,
  StairElement,
} from './engine/bim-contract';
import { dist2 } from './engine/geom-core';
import { polyArea } from './engine/geom-poly';
import { getAssemblyInstances } from './assemblies/AssemblyRegistry';

export interface DerivedTemplateRequest {
  targetId: string;
  elementId: string;
  params: Record<string, string | number | boolean>;
}

/**
 * Derive Cad_Generator template parameters directly FROM a BIMModel element
 * or assembly instance (never re-entered by hand).
 */
export function deriveTemplateParamsFromElement(
  el: BIMElement,
  model: BIMModel,
  targetId?: string,
): DerivedTemplateRequest {
  const label = el.name || el.id;

  // Check if element belongs to an assembly instance with stored params
  const asmId = typeof el.props?.assembly === 'string' ? el.props.assembly : null;
  if (asmId) {
    const inst = getAssemblyInstances(model)[asmId];
    if (inst) {
      return {
        targetId: targetId ?? inst.assemblyId,
        elementId: el.id,
        params: {
          label,
          ...(inst.params as Record<string, string | number | boolean>),
        },
      };
    }
  }

  switch (el.kind) {
    case 'beam': {
      const b = el as BeamElement;
      return {
        targetId: targetId ?? 'beam_detail',
        elementId: b.id,
        params: {
          label,
          span_m: Number(dist2(b.start, b.end).toFixed(3)),
          width_mm: Math.round((b.width || 0.25) * 1000),
          depth_mm: Math.round((b.depth || 0.45) * 1000),
        },
      };
    }
    case 'column': {
      const c = el as ColumnElement;
      return {
        targetId: targetId ?? 'column_detail',
        elementId: c.id,
        params: {
          label,
          width_mm: Math.round((c.width || 0.3) * 1000),
          depth_mm: Math.round((c.depth || 0.3) * 1000),
          height_m: Number((c.height || 3.0).toFixed(3)),
          shape: c.shape,
        },
      };
    }
    case 'slab': {
      const s = el as SlabElement;
      const areaM2 = s.boundary.length >= 3 ? Math.abs(polyArea(s.boundary)) : 0;
      return {
        targetId: targetId ?? 'slab_plan_v3',
        elementId: s.id,
        params: {
          label,
          thickness_mm: Math.round((s.thickness || 0.15) * 1000),
          area_m2: Number(areaM2.toFixed(3)),
        },
      };
    }
    case 'stair': {
      const st = el as StairElement;
      return {
        targetId: targetId ?? 'stair_detail',
        elementId: st.id,
        params: {
          label,
          width_mm: Math.round((st.width || 1.0) * 1000),
          risers: st.risers,
          riser_mm: Math.round((st.riserHeight || 0.175) * 1000),
          tread_mm: Math.round((st.treadDepth || 0.25) * 1000),
        },
      };
    }
    case 'roof': {
      const r = el as RoofElement;
      return {
        targetId: targetId ?? 'roof_truss',
        elementId: r.id,
        params: {
          label,
          pitch_deg: r.pitchDeg,
          overhang_mm: Math.round((r.overhang || 0.6) * 1000),
          roof_type: r.roofType,
        },
      };
    }
    case 'proxy': {
      const px = el as ProxyElement;
      return {
        targetId: targetId ?? px.assemblyId,
        elementId: px.id,
        params: {
          label,
          ...(px.params as Record<string, string | number | boolean>),
        },
      };
    }
    default:
      return {
        targetId: targetId ?? el.kind,
        elementId: el.id,
        params: { label },
      };
  }
}
