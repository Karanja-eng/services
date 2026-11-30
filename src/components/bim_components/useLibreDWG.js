import { useCallback, useState } from 'react';

function extractGeometry(ent) {
  if (!ent || typeof ent !== 'object') {
    return { x: 0, y: 0, w: 0, h: 0 };
  }

  if (ent.startPoint && ent.endPoint) {
    const x1 = Number(ent.startPoint.x) || 0;
    const y1 = Number(ent.startPoint.y) || 0;
    const x2 = Number(ent.endPoint.x) || 0;
    const y2 = Number(ent.endPoint.y) || 0;
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.abs(x2 - x1),
      h: Math.abs(y2 - y1),
    };
  }

  if (Array.isArray(ent.vertices) && ent.vertices.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const v of ent.vertices) {
      const vx = Number(v.x) || 0;
      const vy = Number(v.y) || 0;
      minX = Math.min(minX, vx);
      minY = Math.min(minY, vy);
      maxX = Math.max(maxX, vx);
      maxY = Math.max(maxY, vy);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  if (ent.center && ent.radius !== undefined) {
    const r = Number(ent.radius) || 0;
    const cx = Number(ent.center.x) || 0;
    const cy = Number(ent.center.y) || 0;
    return { x: cx - r, y: cy - r, w: r * 2, h: r * 2 };
  }

  if (ent.insertionPoint || ent.position) {
    const pt = ent.insertionPoint || ent.position;
    return {
      x: Number(pt.x) || 0,
      y: Number(pt.y) || 0,
      w: Number(ent.width) || 0.3,
      h: Number(ent.height) || 0.3,
    };
  }

  return { x: 0, y: 0, w: 0, h: 0 };
}

/**
 * React hook wrapping LibreDWG WASM (`@mlightcad/libredwg-web`) to parse
 * a `.dwg` File or ArrayBuffer into a normalised JSON entity list.
 *
 * @returns {{
 *   parseDWG: (fileOrBuffer: File|ArrayBuffer) => Promise<Array<{handle: string, type: string, layer: string, geometry: {x: number, y: number, w: number, h: number}}>>,
 *   entities: Array<{handle: string, type: string, layer: string, geometry: {x: number, y: number, w: number, h: number}}>,
 *   parseError: string|null,
 *   isParsing: boolean,
 * }}
 */
export function useLibreDWG() {
  const [entities, setEntities] = useState([]);
  const [parseError, setParseError] = useState(null);
  const [isParsing, setIsParsing] = useState(false);

  const parseDWG = useCallback(async (fileOrBuffer) => {
    setIsParsing(true);
    setParseError(null);

    try {
      let buffer;
      if (fileOrBuffer instanceof ArrayBuffer) {
        buffer = fileOrBuffer;
      } else if (fileOrBuffer && typeof fileOrBuffer.arrayBuffer === 'function') {
        buffer = await fileOrBuffer.arrayBuffer();
      } else {
        throw new Error('Expected a File or ArrayBuffer for DWG parsing.');
      }

      const libredwgModule = await import('@mlightcad/libredwg-web');
      const LibreDwg = libredwgModule.LibreDwg || libredwgModule.default?.LibreDwg || libredwgModule.default;
      const Dwg_File_Type = libredwgModule.Dwg_File_Type || { DWG: 0 };

      if (!LibreDwg || typeof LibreDwg.create !== 'function') {
        throw new Error('LibreDwg WASM runtime is not available.');
      }

      const instance = await LibreDwg.create();
      const dwgData = instance.dwg_read_data(buffer, Dwg_File_Type.DWG);
      if (!dwgData) {
        throw new Error('LibreDWG could not decode the DWG file.');
      }

      const db = instance.convert(dwgData);
      instance.dwg_free?.(dwgData);

      const rawEntities = db?.entities || db?.modelSpace?.entities || [];
      const normalized = rawEntities.map((ent, idx) => ({
        handle: String(ent.handle ?? ent.id ?? idx + 1),
        type: String(ent.type || ent.dxftype || 'UNKNOWN'),
        layer: String(ent.layer || '0'),
        geometry: extractGeometry(ent),
      }));

      setEntities(normalized);
      return normalized;
    } catch (err) {
      const msg = err?.message || 'Failed to parse DWG file.';
      setParseError(msg);
      setEntities([]);
      return [];
    } finally {
      setIsParsing(false);
    }
  }, []);

  return { parseDWG, entities, parseError, isParsing };
}

export default useLibreDWG;
