import axios from 'axios';
import { API_BASE } from '../config/runtime';
import { DXFImporter } from './importers/DXFImporter';

const LAYER_BY_TYPE = {
  beam: 'BEAM',
  column: 'COLUMN',
  slab: 'SLAB',
  foundation: 'FOUNDATION',
  wall: 'WALL',
  void: 'VOID',
};

function getMLight() {
  return typeof window !== 'undefined' ? window.__FUNDI_MLIGHT__ : null;
}

/**
 * Push a structural element from InteractiveStructureBuilder to the shared
 * MLightCAD workspace instance via its adapter event bridge.
 */
export function syncStructuralElementToMLight(el, action = 'create') {
  const mlight = getMLight();
  if (!mlight || !el) return;

  const id = el.id || `sb_${Date.now()}`;
  if (action === 'delete') {
    mlight.deleteEntity?.(id);
    return;
  }

  const type = String(el.type || 'generic').toLowerCase();
  const layer = LAYER_BY_TYPE[type] || (el.layer ? String(el.layer).toUpperCase() : '0');
  const pos = el.position || {};
  const start = el.start || (pos.x != null ? { x: pos.x * 1000, y: (pos.z ?? pos.y ?? 0) * 1000 } : null);
  const end = el.end || (pos.x2 != null ? { x: pos.x2 * 1000, y: (pos.z2 ?? pos.y2 ?? 0) * 1000 } : null);

  let vertices = [];
  if (Array.isArray(el.vertices) && el.vertices.length) {
    vertices = el.vertices.map((v) =>
      Array.isArray(v) ? [v[0] * 1000, v[1] * 1000] : [v.x * 1000, (v.y ?? v.z ?? 0) * 1000]
    );
  } else if (start && end) {
    vertices = [
      [start.x, start.y],
      [end.x, end.y],
    ];
  } else if (start) {
    const w = ((el.properties?.width ?? el.width ?? 0.3) * 1000);
    const d = ((el.properties?.depth ?? el.depth ?? el.length ?? 0.3) * 1000);
    vertices = [
      [start.x - w / 2, start.y - d / 2],
      [start.x + w / 2, start.y - d / 2],
      [start.x + w / 2, start.y + d / 2],
      [start.x - w / 2, start.y + d / 2],
    ];
  }

  const entity = {
    id,
    type: vertices.length > 2 ? 'LWPOLYLINE' : 'LINE',
    layer,
    vertices,
    closed: vertices.length > 2,
  };

  if (action === 'modify') {
    mlight.updateEntity?.(id, entity);
  } else {
    mlight.addEntity?.(entity);
  }
}

/**
 * Push a 2D CAD Drawer object to the shared MLightCAD workspace instance.
 */
export function syncCadObjectToMLight(obj, action = 'create') {
  const mlight = getMLight();
  if (!mlight || !obj) return;

  const id = obj.id || `cad_${Date.now()}`;
  if (action === 'delete') {
    mlight.deleteEntity?.(id);
    return;
  }

  const layer = (obj.layer || obj.layerId || '0').toString().toUpperCase();
  let entity = { id, layer, type: 'LINE', vertices: [] };

  if (obj.type === 'line' || (obj.x1 != null && obj.y1 != null && obj.x2 != null && obj.y2 != null)) {
    entity = {
      id,
      layer,
      type: 'LINE',
      vertices: [[obj.x1, obj.y1], [obj.x2, obj.y2]],
    };
  } else if (obj.type === 'rect' && obj.width != null && obj.height != null) {
    const x = obj.x ?? 0;
    const y = obj.y ?? 0;
    entity = {
      id,
      layer,
      type: 'LWPOLYLINE',
      closed: true,
      vertices: [[x, y], [x + obj.width, y], [x + obj.width, y + obj.height], [x, y + obj.height]],
    };
  } else if (obj.type === 'circle' && obj.radius != null) {
    entity = {
      id,
      layer,
      type: 'CIRCLE',
      center: { x: obj.x ?? 0, y: obj.y ?? 0 },
      radius: obj.radius,
    };
  } else if (Array.isArray(obj.points)) {
    const pts = [];
    for (let i = 0; i + 1 < obj.points.length; i += 2) {
      pts.push([obj.points[i], obj.points[i + 1]]);
    }
    entity = {
      id,
      layer,
      type: 'LWPOLYLINE',
      closed: !!obj.closed,
      vertices: pts,
    };
  }

  if (action === 'modify') {
    mlight.updateEntity?.(id, entity);
  } else {
    mlight.addEntity?.(entity);
  }
}

/**
 * POST a DXF Blob/File to /api/bim/import-dxf and populate BIMCore via DXFImporter.
 * BIMCore then notifies MLightCADAdapter (2D) and ThatOpenAdapter (3D).
 */
export async function importDxfBlobToBIM(dxfBlobOrFile, bimCore, filename = 'slab_plan.dxf') {
  if (!dxfBlobOrFile || !bimCore) return null;
  const form = new FormData();
  const file =
    dxfBlobOrFile instanceof File
      ? dxfBlobOrFile
      : new File([dxfBlobOrFile], filename, { type: 'application/dxf' });
  form.append('file', file);

  const response = await axios.post(`${API_BASE}/api/bim/import-dxf`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  const importer = new DXFImporter();
  return importer.import(response.data, bimCore);
}
