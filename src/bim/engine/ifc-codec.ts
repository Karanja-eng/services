import type {
  BIMElement,
  BIMModel,
  BeamElement,
  ColumnElement,
  DoorElement,
  Id,
  RoofElement,
  SlabElement,
  SpaceElement,
  StairElement,
  Storey,
  WallElement,
  WindowElement,
} from './bim-contract';
import { emptyMeta, newId } from './bim-store';
import { defaultMaterials } from './materials';

export interface IfcSpatialNode {
  expressId: number;
  ifcClass: string;
  globalId: string;
  name: string;
  elevation?: number;
  elementId?: Id;
  children: IfcSpatialNode[];
}

export interface IfcImportResult {
  model: BIMModel;
  spatialTree: IfcSpatialNode;
  schema: string;
  warnings: string[];
  elementCount: number;
}

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function makeIfcGuid(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let out = '';
  for (let i = 0; i < 22; i++) {
    h = Math.imul(h ^ (i + 17), 16777619);
    out += IFC_GUID_CHARS[(h >>> 0) % 64];
  }
  return out;
}

const escIfc = (s: string): string => String(s ?? '').replace(/'/g, "''");

/** Export a BIMModel to IFC4 STEP (ISO-10303-21) text. */
export function exportModelToIfc4(model: BIMModel): string {
  const lines: string[] = [];
  let nextId = 1;
  const add = (expr: string): number => {
    const id = nextId++;
    lines.push(`#${id}=${expr};`);
    return id;
  };

  const nowIso = new Date().toISOString().slice(0, 19);
  const orgId = add(`IFCORGANIZATION($,'Fundi Studio',$,$,$)`);
  const appId = add(`IFCAPPLICATION(#${orgId},'1.0','Fundi Studio','Fundi')`);
  const personId = add(`IFCPERSON($,'${escIfc(model.meta.author || 'Engineer')}',$,$,$,$,$,$)`);
  const pAndOId = add(`IFCPERSONANDORGANIZATION(#${personId},#${orgId},$)`);
  const ownerId = add(`IFCOWNERHISTORY(#${pAndOId},#${appId},$,.ADDED.,$,#${pAndOId},#${appId},${Math.floor(Date.now() / 1000)})`);

  const origin3 = add(`IFCCARTESIANPOINT((0.,0.,0.))`);
  const dirZ = add(`IFCDIRECTION((0.,0.,1.))`);
  const dirX = add(`IFCDIRECTION((1.,0.,0.))`);
  const worldPlacement = add(`IFCAXIS2PLACEMENT3D(#${origin3},#${dirZ},#${dirX})`);

  const lenUnit = add(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
  const areaUnit = add(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`);
  const volUnit = add(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`);
  const unitAssign = add(`IFCUNITASSIGNMENT((#${lenUnit},#${areaUnit},#${volUnit}))`);
  const ctxId = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldPlacement},$)`);

  const projGuid = makeIfcGuid(model.id);
  const projId = add(`IFCPROJECT('${projGuid}',#${ownerId},'${escIfc(model.meta.name || 'Untitled Project')}',$,$,$,$,(#${ctxId}),#${unitAssign})`);

  const sitePlace = add(`IFCLOCALPLACEMENT($,#${worldPlacement})`);
  const siteId = add(`IFCSITE('${makeIfcGuid(model.id + ':site')}',#${ownerId},'${escIfc(model.meta.location || 'Site')}',$,$,#${sitePlace},$,$,.ELEMENT.,$,$,$,$,$)`);
  add(`IFCRELAGGREGATES('${makeIfcGuid(model.id + ':agg:site')}',#${ownerId},$,$,#${projId},(#${siteId}))`);

  const bldgPlace = add(`IFCLOCALPLACEMENT(#${sitePlace},#${worldPlacement})`);
  const bldgId = add(`IFCBUILDING('${makeIfcGuid(model.id + ':bldg')}',#${ownerId},'${escIfc(model.meta.name || 'Building')}',$,$,#${bldgPlace},$,$,.ELEMENT.,$,$,$)`);
  add(`IFCRELAGGREGATES('${makeIfcGuid(model.id + ':agg:bldg')}',#${ownerId},$,$,#${siteId},(#${bldgId}))`);

  const storeyIfcIds = new Map<Id, { ifcId: number; placeId: number }>();
  const storeyRefs: string[] = [];

  for (const st of model.storeys) {
    const pt = add(`IFCCARTESIANPOINT((0.,0.,${st.elevation.toFixed(4)}))`);
    const ax = add(`IFCAXIS2PLACEMENT3D(#${pt},#${dirZ},#${dirX})`);
    const lp = add(`IFCLOCALPLACEMENT(#${bldgPlace},#${ax})`);
    const stId = add(`IFCBUILDINGSTOREY('${makeIfcGuid(st.id)}',#${ownerId},'${escIfc(st.name)}',$,$,#${lp},$,$,.ELEMENT.,${st.elevation.toFixed(4)})`);
    storeyIfcIds.set(st.id, { ifcId: stId, placeId: lp });
    storeyRefs.push(`#${stId}`);
  }
  if (storeyRefs.length) {
    add(`IFCRELAGGREGATES('${makeIfcGuid(model.id + ':agg:storeys')}',#${ownerId},$,$,#${bldgId},(${storeyRefs.join(',')}))`);
  }

  const storeyElements = new Map<Id, number[]>();
  const matCache = new Map<string, number>();

  for (const el of model.elements) {
    const stInfo = storeyIfcIds.get(el.storeyId) ?? storeyIfcIds.values().next().value;
    if (!stInfo) continue;

    let px = 0, py = 0, pz = 0, dx = 1, dy = 0;
    let descPayload: Record<string, unknown> = { kind: el.kind, material: el.material, layer: el.layer };

    if (el.kind === 'wall') {
      const a = el.path[0] ?? { x: 0, y: 0 };
      const b = el.path[1] ?? { x: a.x + 1, y: a.y };
      px = a.x; py = a.y; pz = el.baseOffset;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      dx = (b.x - a.x) / len; dy = (b.y - a.y) / len;
      descPayload = { ...descPayload, path: el.path, thickness: el.thickness, height: el.height, baseOffset: el.baseOffset, justification: el.justification, closed: el.closed };
    } else if (el.kind === 'beam') {
      px = el.start.x; py = el.start.y; pz = el.topZ - el.depth;
      const len = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) || 1;
      dx = (el.end.x - el.start.x) / len; dy = (el.end.y - el.start.y) / len;
      descPayload = { ...descPayload, start: el.start, end: el.end, width: el.width, depth: el.depth, topZ: el.topZ };
    } else if (el.kind === 'column') {
      px = el.position.x; py = el.position.y; pz = el.baseOffset;
      dx = Math.cos(el.rotation); dy = Math.sin(el.rotation);
      descPayload = { ...descPayload, position: el.position, width: el.width, depth: el.depth, height: el.height, shape: el.shape, baseOffset: el.baseOffset };
    } else if (el.kind === 'slab') {
      px = el.boundary[0]?.x ?? 0; py = el.boundary[0]?.y ?? 0; pz = el.topZ - el.thickness;
      descPayload = { ...descPayload, boundary: el.boundary, thickness: el.thickness, topZ: el.topZ };
    } else if (el.kind === 'door' || el.kind === 'window') {
      px = el.position.x; py = el.position.y; pz = el.sillHeight;
      dx = Math.cos(el.rotation); dy = Math.sin(el.rotation);
      descPayload = { ...descPayload, hostWallId: el.hostWallId, distance: el.distance, position: el.position, rotation: el.rotation, width: el.width, height: el.height, sillHeight: el.sillHeight };
    } else if (el.kind === 'roof') {
      px = el.boundary[0]?.x ?? 0; py = el.boundary[0]?.y ?? 0; pz = el.baseZ;
      descPayload = { ...descPayload, boundary: el.boundary, roofType: el.roofType, pitchDeg: el.pitchDeg, overhang: el.overhang, thickness: el.thickness, baseZ: el.baseZ };
    } else if (el.kind === 'stair') {
      px = el.position.x; py = el.position.y; pz = el.baseZ;
      descPayload = { ...descPayload, position: el.position, width: el.width, length: el.length, risers: el.risers, height: el.height, baseZ: el.baseZ };
    } else if (el.kind === 'space') {
      px = el.boundary[0]?.x ?? 0; py = el.boundary[0]?.y ?? 0;
      descPayload = { ...descPayload, boundary: el.boundary, number: el.number, label: el.label, area: el.area };
    }

    const pt = add(`IFCCARTESIANPOINT((${px.toFixed(4)},${py.toFixed(4)},${pz.toFixed(4)}))`);
    const dir = add(`IFCDIRECTION((${dx.toFixed(6)},${dy.toFixed(6)},0.))`);
    const ax = add(`IFCAXIS2PLACEMENT3D(#${pt},#${dirZ},#${dir})`);
    const lp = add(`IFCLOCALPLACEMENT(#${stInfo.placeId},#${ax})`);

    const ifcClass = (el.ifcClass || classForKind(el.kind)).toUpperCase();
    const guid = makeIfcGuid(el.id);
    const encPayload = escIfc(JSON.stringify(descPayload));

    let elIfcId: number;
    if (ifcClass === 'IFCSPACE') {
      elIfcId = add(`IFCSPACE('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$,.ELEMENT.,.INTERNAL.,$)`);
    } else if (ifcClass === 'IFCROOF') {
      elIfcId = add(`IFCROOF('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$,.GABLE_ROOF.)`);
    } else if (ifcClass === 'IFCSLAB') {
      elIfcId = add(`IFCSLAB('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$,.FLOOR.)`);
    } else if (ifcClass === 'IFCDOOR') {
      elIfcId = add(`IFCDOOR('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$,${el.kind === 'door' ? el.height.toFixed(3) : '2.100'},${el.kind === 'door' ? el.width.toFixed(3) : '0.900'},$,$,$)`);
    } else if (ifcClass === 'IFCWINDOW') {
      elIfcId = add(`IFCWINDOW('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$,${el.kind === 'window' ? el.height.toFixed(3) : '1.200'},${el.kind === 'window' ? el.width.toFixed(3) : '1.200'},$,$,$)`);
    } else {
      elIfcId = add(`${ifcClass}('${guid}',#${ownerId},'${escIfc(el.name)}','${encPayload}',$,#${lp},$,$)`);
    }

    // Material association
    let matId = matCache.get(el.material);
    if (!matId) {
      matId = add(`IFCMATERIAL('${escIfc(el.material)}',$,$)`);
      matCache.set(el.material, matId);
    }
    add(`IFCRELASSOCIATESMATERIAL('${makeIfcGuid(el.id + ':mat')}',#${ownerId},$,$,(#${elIfcId}),#${matId})`);

    // PropertySet for Fundi metadata & design results
    const propIds: number[] = [];
    propIds.push(add(`IFCPROPERTYSINGLEVALUE('FundiId',$,IFCIDENTIFIER('${escIfc(el.id)}'),$)`));
    propIds.push(add(`IFCPROPERTYSINGLEVALUE('Discipline',$,IFCLABEL('${escIfc(el.discipline)}'),$)`));
    if (el.props?.design && typeof el.props.design === 'object') {
      const d = el.props.design as Record<string, unknown>;
      if (typeof d.utilization === 'number') {
        propIds.push(add(`IFCPROPERTYSINGLEVALUE('Utilization',$,IFCREAL(${d.utilization.toFixed(4)}),$)`));
      }
    }
    const psetId = add(`IFCPROPERTYSET('${makeIfcGuid(el.id + ':pset')}',#${ownerId},'Pset_FundiCommon',$,(${propIds.map((p) => `#${p}`).join(',')}))`);
    add(`IFCRELDEFINESBYPROPERTIES('${makeIfcGuid(el.id + ':relp')}',#${ownerId},$,$,(#${elIfcId}),#${psetId})`);

    const list = storeyElements.get(el.storeyId) ?? [];
    list.push(elIfcId);
    storeyElements.set(el.storeyId, list);
  }

  for (const [sId, ids] of storeyElements) {
    const stInfo = storeyIfcIds.get(sId);
    if (!stInfo || !ids.length) continue;
    add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${makeIfcGuid(sId + ':cont')}',#${ownerId},$,$,(${ids.map((i) => `#${i}`).join(',')}),#${stInfo.ifcId})`);
  }

  return [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');`,
    `FILE_NAME('${escIfc(model.meta.name || 'model')}.ifc','${nowIso}',('${escIfc(model.meta.author || 'Fundi')}'),('Fundi Studio'),'Fundi IFC4','Fundi Studio','');`,
    `FILE_SCHEMA(('IFC4'));`,
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
}

function classForKind(kind: BIMElement['kind']): string {
  switch (kind) {
    case 'wall': return 'IfcWall';
    case 'door': return 'IfcDoor';
    case 'window': return 'IfcWindow';
    case 'column': return 'IfcColumn';
    case 'beam': return 'IfcBeam';
    case 'slab': return 'IfcSlab';
    case 'roof': return 'IfcRoof';
    case 'stair': return 'IfcStair';
    case 'space': return 'IfcSpace';
    default: return 'IfcBuildingElementProxy';
  }
}

function splitStepArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "'" && raw[i + 1] === "'") {
      cur += "''";
      i++;
      continue;
    }
    if (ch === "'") {
      inStr = !inStr;
      cur += ch;
      continue;
    }
    if (!inStr) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) {
        args.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

const unquote = (s: string | undefined): string => {
  if (!s || s === '$' || s === '*') return '';
  const t = s.trim();
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};

const parseRef = (s: string | undefined): number | null => {
  if (!s) return null;
  const m = s.trim().match(/^#(\d+)$/);
  return m ? Number(m[1]) : null;
};

const parseRefList = (s: string | undefined): number[] => {
  if (!s) return [];
  const matches = s.match(/#\d+/g);
  return matches ? matches.map((m) => Number(m.slice(1))) : [];
};

const parseNumList = (s: string | undefined): number[] => {
  if (!s) return [];
  return s.replace(/[()]/g, '').split(',').map((x) => Number(x.trim())).filter(Number.isFinite);
};

/** Parse an IFC2x3 or IFC4 STEP text into a native BIMModel + spatial tree. */
export function importIfcTextToModel(ifcText: string, fileName = 'model.ifc'): IfcImportResult {
  const warnings: string[] = [];
  const schemaMatch = ifcText.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
  const schema = schemaMatch?.[1] ?? 'IFC4';

  const entities = new Map<number, { id: number; type: string; args: string[] }>();
  const re = /#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*?)\)\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ifcText)) !== null) {
    entities.set(Number(m[1]), {
      id: Number(m[1]),
      type: m[2]!.toUpperCase(),
      args: splitStepArgs(m[3]!),
    });
  }

  // Resolve local placement -> world (x, y, z, rot)
  const resolvePlacement = (lpId: number | null, depth = 0): { x: number; y: number; z: number; rot: number } => {
    if (!lpId || depth > 12) return { x: 0, y: 0, z: 0, rot: 0 };
    const lp = entities.get(lpId);
    if (!lp || lp.type !== 'IFCLOCALPLACEMENT') return { x: 0, y: 0, z: 0, rot: 0 };
    const parent = resolvePlacement(parseRef(lp.args[0]), depth + 1);
    const axId = parseRef(lp.args[1]);
    const ax = axId ? entities.get(axId) : null;
    if (!ax) return parent;
    const pt = parseRef(ax.args[0]) ? entities.get(parseRef(ax.args[0])!) : null;
    const coords = pt ? parseNumList(pt.args[0]) : [0, 0, 0];
    const dirRef = parseRef(ax.args[2]);
    const dirEnt = dirRef ? entities.get(dirRef) : null;
    const dirVec = dirEnt ? parseNumList(dirEnt.args[0]) : [1, 0, 0];
    const rot = Math.atan2(dirVec[1] ?? 0, dirVec[0] ?? 1);
    return {
      x: parent.x + (coords[0] ?? 0),
      y: parent.y + (coords[1] ?? 0),
      z: parent.z + (coords[2] ?? 0),
      rot: parent.rot + rot,
    };
  };

  // Spatial containment: element expressId -> storey expressId
  const elToStorey = new Map<number, number>();
  const aggParentToChildren = new Map<number, number[]>();
  const matByElement = new Map<number, string>();
  const propsByElement = new Map<number, Record<string, string | number>>();

  for (const ent of entities.values()) {
    if (ent.type === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') {
      const relEls = parseRefList(ent.args[4]);
      const stRef = parseRef(ent.args[5]);
      if (stRef) {
        for (const eid of relEls) elToStorey.set(eid, stRef);
      }
    } else if (ent.type === 'IFCRELAGGREGATES') {
      const pRef = parseRef(ent.args[4]);
      const cRefs = parseRefList(ent.args[5]);
      if (pRef) aggParentToChildren.set(pRef, [...(aggParentToChildren.get(pRef) ?? []), ...cRefs]);
    } else if (ent.type === 'IFCRELASSOCIATESMATERIAL') {
      const relEls = parseRefList(ent.args[4]);
      const matRef = parseRef(ent.args[5]);
      const matEnt = matRef ? entities.get(matRef) : null;
      const matName = matEnt ? unquote(matEnt.args[0]).toLowerCase() : 'concrete';
      for (const eid of relEls) matByElement.set(eid, matName || 'concrete');
    } else if (ent.type === 'IFCRELDEFINESBYPROPERTIES') {
      const relEls = parseRefList(ent.args[4]);
      const psetRef = parseRef(ent.args[5]);
      const pset = psetRef ? entities.get(psetRef) : null;
      if (pset && pset.type === 'IFCPROPERTYSET') {
        const propRefs = parseRefList(pset.args[4]);
        const kv: Record<string, string | number> = {};
        for (const pr of propRefs) {
          const pe = entities.get(pr);
          if (pe && pe.type === 'IFCPROPERTYSINGLEVALUE') {
            const k = unquote(pe.args[0]);
            const vRaw = pe.args[2] ?? '';
            const mVal = vRaw.match(/\(([^)]+)\)/);
            const valStr = mVal ? unquote(mVal[1]) : unquote(vRaw);
            const num = Number(valStr);
            if (k) kv[k] = Number.isFinite(num) && valStr !== '' ? num : valStr;
          }
        }
        for (const eid of relEls) {
          propsByElement.set(eid, { ...(propsByElement.get(eid) ?? {}), ...kv });
        }
      }
    }
  }

  // Build Storeys
  const storeys: Storey[] = [];
  const storeyExprToId = new Map<number, Id>();
  const storeyEnts = [...entities.values()].filter((e) => e.type === 'IFCBUILDINGSTOREY');
  if (storeyEnts.length === 0) {
    storeys.push({ id: 'storey_0', name: 'Ground Floor', index: 0, elevation: 0, height: 3.0 });
  } else {
    storeyEnts
      .sort((a, b) => (Number(a.args[9]) || 0) - (Number(b.args[9]) || 0))
      .forEach((st, idx) => {
        const id = newId('storey');
        const elev = Number(st.args[9]);
        storeys.push({
          id,
          name: unquote(st.args[2]) || `Storey ${idx}`,
          index: idx,
          elevation: Number.isFinite(elev) ? elev : idx * 3.0,
          height: 3.0,
        });
        storeyExprToId.set(st.id, id);
      });
    for (let i = 0; i < storeys.length - 1; i++) {
      const h = storeys[i + 1]!.elevation - storeys[i]!.elevation;
      if (h > 0.5) storeys[i]!.height = h;
    }
  }

  const elements: BIMElement[] = [];
  const exprToBimId = new Map<number, Id>();
  const PRODUCT_TYPES = new Set([
    'IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCDOOR', 'IFCWINDOW',
    'IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCROOF', 'IFCSTAIR',
    'IFCSTAIRFLIGHT', 'IFCSPACE', 'IFCFOOTING', 'IFCBUILDINGELEMENTPROXY',
  ]);

  for (const ent of entities.values()) {
    if (!PRODUCT_TYPES.has(ent.type)) continue;
    const guid = unquote(ent.args[0]);
    const name = unquote(ent.args[2]) || ent.type;
    const desc = unquote(ent.args[3]);
    const lpId = parseRef(ent.args[5]);
    const place = resolvePlacement(lpId);
    const stExpr = elToStorey.get(ent.id);
    const storeyId = (stExpr ? storeyExprToId.get(stExpr) : undefined) ?? storeys[0]!.id;
    const mat = matByElement.get(ent.id) ?? 'concrete';
    const extraProps = propsByElement.get(ent.id) ?? {};

    let parsedDesc: Record<string, any> | null = null;
    if (desc.startsWith('{')) {
      try {
        parsedDesc = JSON.parse(desc);
      } catch {
        parsedDesc = null;
      }
    }

    const id = typeof extraProps.FundiId === 'string' && extraProps.FundiId ? extraProps.FundiId : newId('ifc');
    exprToBimId.set(ent.id, id);
    const base = {
      id,
      name,
      discipline: (typeof extraProps.Discipline === 'string' ? extraProps.Discipline : 'architectural') as BIMElement['discipline'],
      storeyId,
      layer: parsedDesc?.layer || 'A-IFC',
      material: parsedDesc?.material || mat,
      ifcClass: ent.type,
      props: { ...extraProps, ifcGlobalId: guid, expressId: ent.id },
      confidence: 1,
    };

    if (ent.type === 'IFCWALL' || ent.type === 'IFCWALLSTANDARDCASE') {
      const path = Array.isArray(parsedDesc?.path) && parsedDesc.path.length >= 2
        ? parsedDesc.path
        : [{ x: place.x, y: place.y }, { x: place.x + Math.cos(place.rot) * 4, y: place.y + Math.sin(place.rot) * 4 }];
      const w: WallElement = {
        ...base,
        kind: 'wall',
        path,
        closed: Boolean(parsedDesc?.closed),
        thickness: Number(parsedDesc?.thickness) || 0.2,
        height: Number(parsedDesc?.height) || 3.0,
        baseOffset: Number(parsedDesc?.baseOffset) || 0,
        justification: parsedDesc?.justification || 'center',
        function: 'external',
        finishes: [],
      };
      elements.push(w);
    } else if (ent.type === 'IFCCOLUMN') {
      const col: ColumnElement = {
        ...base,
        kind: 'column',
        discipline: 'structural',
        position: parsedDesc?.position ?? { x: place.x, y: place.y },
        rotation: place.rot,
        shape: parsedDesc?.shape || 'rect',
        width: Number(parsedDesc?.width) || 0.3,
        depth: Number(parsedDesc?.depth) || 0.3,
        height: Number(parsedDesc?.height) || 3.0,
        baseOffset: Number(parsedDesc?.baseOffset) || 0,
        structural: true,
        flangeThickness: 0.015,
        webThickness: 0.01,
      };
      elements.push(col);
    } else if (ent.type === 'IFCBEAM') {
      const beam: BeamElement = {
        ...base,
        kind: 'beam',
        discipline: 'structural',
        start: parsedDesc?.start ?? { x: place.x, y: place.y },
        end: parsedDesc?.end ?? { x: place.x + Math.cos(place.rot) * 4, y: place.y + Math.sin(place.rot) * 4 },
        width: Number(parsedDesc?.width) || 0.25,
        depth: Number(parsedDesc?.depth) || 0.45,
        topZ: Number(parsedDesc?.topZ) || 3.0,
        structural: true,
        profile: 'rect',
        flangeWidth: 0.25,
        flangeThickness: 0.015,
        webThickness: 0.01,
      };
      elements.push(beam);
    } else if (ent.type === 'IFCSLAB') {
      const boundary = Array.isArray(parsedDesc?.boundary) && parsedDesc.boundary.length >= 3
        ? parsedDesc.boundary
        : [
            { x: place.x, y: place.y },
            { x: place.x + 4, y: place.y },
            { x: place.x + 4, y: place.y + 4 },
            { x: place.x, y: place.y + 4 },
          ];
      const slab: SlabElement = {
        ...base,
        kind: 'slab',
        discipline: 'structural',
        boundary,
        holes: [],
        thickness: Number(parsedDesc?.thickness) || 0.15,
        topZ: Number(parsedDesc?.topZ) || 0,
        structural: true,
      };
      elements.push(slab);
    } else if (ent.type === 'IFCDOOR') {
      const h = Number(ent.args[8]);
      const w = Number(ent.args[9]);
      const door: DoorElement = {
        ...base,
        kind: 'door',
        hostWallId: parsedDesc?.hostWallId || '',
        distance: Number(parsedDesc?.distance) || 0,
        position: parsedDesc?.position ?? { x: place.x, y: place.y },
        rotation: Number(parsedDesc?.rotation) ?? place.rot,
        width: Number(parsedDesc?.width) || (Number.isFinite(w) && w > 0 ? w : 0.9),
        height: Number(parsedDesc?.height) || (Number.isFinite(h) && h > 0 ? h : 2.1),
        sillHeight: Number(parsedDesc?.sillHeight) || 0,
        frameWidth: 0.05,
        frameDepth: 0.12,
        swingSide: 1,
        hinge: 'left',
        familyId: 'door.single',
        operation: 'single',
      };
      elements.push(door);
    } else if (ent.type === 'IFCWINDOW') {
      const h = Number(ent.args[8]);
      const w = Number(ent.args[9]);
      const win: WindowElement = {
        ...base,
        kind: 'window',
        hostWallId: parsedDesc?.hostWallId || '',
        distance: Number(parsedDesc?.distance) || 0,
        position: parsedDesc?.position ?? { x: place.x, y: place.y },
        rotation: Number(parsedDesc?.rotation) ?? place.rot,
        width: Number(parsedDesc?.width) || (Number.isFinite(w) && w > 0 ? w : 1.2),
        height: Number(parsedDesc?.height) || (Number.isFinite(h) && h > 0 ? h : 1.2),
        sillHeight: Number(parsedDesc?.sillHeight) || 0.9,
        frameWidth: 0.05,
        frameDepth: 0.1,
        swingSide: 1,
        hinge: 'left',
        panes: 2,
        familyId: 'window.casement',
        operation: 'casement',
      };
      elements.push(win);
    } else if (ent.type === 'IFCROOF') {
      const boundary = Array.isArray(parsedDesc?.boundary) && parsedDesc.boundary.length >= 3
        ? parsedDesc.boundary
        : [{ x: place.x, y: place.y }, { x: place.x + 5, y: place.y }, { x: place.x + 5, y: place.y + 5 }, { x: place.x, y: place.y + 5 }];
      const roof: RoofElement = {
        ...base,
        kind: 'roof',
        boundary,
        roofType: parsedDesc?.roofType || 'gable',
        pitchDeg: Number(parsedDesc?.pitchDeg) || 22.5,
        overhang: Number(parsedDesc?.overhang) || 0.6,
        thickness: Number(parsedDesc?.thickness) || 0.05,
        elevation: Number(parsedDesc?.baseZ) || 3.0,
        baseZ: Number(parsedDesc?.baseZ) || 3.0,
      };
      elements.push(roof);
    } else if (ent.type === 'IFCSTAIR' || ent.type === 'IFCSTAIRFLIGHT') {
      const stair: StairElement = {
        ...base,
        kind: 'stair',
        position: parsedDesc?.position ?? { x: place.x, y: place.y },
        origin: parsedDesc?.position ?? { x: place.x, y: place.y },
        rotation: place.rot,
        direction: 1,
        width: Number(parsedDesc?.width) || 1.1,
        length: Number(parsedDesc?.length) || 3.2,
        risers: Number(parsedDesc?.risers) || 16,
        riserHeight: 0.1875,
        treadDepth: 0.25,
        height: Number(parsedDesc?.height) || 3.0,
        baseOffset: 0,
        baseZ: Number(parsedDesc?.baseZ) || 0,
        stairType: 'straight',
        shape: 'straight',
        flightSplit: 0.5,
        landingDepth: 1.0,
        turn: 1,
        waist: 0.15,
        handrail: true,
        familyId: 'stair.straight',
      };
      elements.push(stair);
    } else if (ent.type === 'IFCSPACE') {
      const boundary = Array.isArray(parsedDesc?.boundary) && parsedDesc.boundary.length >= 3
        ? parsedDesc.boundary
        : [{ x: place.x, y: place.y }, { x: place.x + 3, y: place.y }, { x: place.x + 3, y: place.y + 3 }, { x: place.x, y: place.y + 3 }];
      const space: SpaceElement = {
        ...base,
        kind: 'space',
        boundary,
        holes: [],
        number: parsedDesc?.number || '101',
        label: parsedDesc?.label || name,
        area: Number(parsedDesc?.area) || 9,
        category: 'Room',
      };
      elements.push(space);
    } else if (ent.type === 'IFCFOOTING') {
      const col: ColumnElement = {
        ...base,
        kind: 'column',
        discipline: 'structural',
        position: { x: place.x, y: place.y },
        rotation: place.rot,
        shape: 'rect',
        width: 1.2,
        depth: 1.2,
        height: 0.45,
        baseOffset: -0.45,
        structural: true,
        flangeThickness: 0.015,
        webThickness: 0.01,
      };
      elements.push(col);
    }
  }

  // Build spatial tree
  const projEnt = [...entities.values()].find((e) => e.type === 'IFCPROJECT');
  const siteEnt = [...entities.values()].find((e) => e.type === 'IFCSITE');
  const bldgEnt = [...entities.values()].find((e) => e.type === 'IFCBUILDING');

  const storeyNodes: IfcSpatialNode[] = storeys.map((st, i) => {
    const stEnt = storeyEnts[i];
    const stEls = elements.filter((e) => e.storeyId === st.id);
    return {
      expressId: stEnt?.id ?? 100 + i,
      ifcClass: 'IfcBuildingStorey',
      globalId: stEnt ? unquote(stEnt.args[0]) : makeIfcGuid(st.id),
      name: st.name,
      elevation: st.elevation,
      children: stEls.map((el) => ({
        expressId: Number(el.props.expressId) || 0,
        ifcClass: el.ifcClass,
        globalId: String(el.props.ifcGlobalId || el.id),
        name: el.name,
        elementId: el.id,
        children: [],
      })),
    };
  });

  const spatialTree: IfcSpatialNode = {
    expressId: projEnt?.id ?? 1,
    ifcClass: 'IfcProject',
    globalId: projEnt ? unquote(projEnt.args[0]) : makeIfcGuid(fileName),
    name: (projEnt ? unquote(projEnt.args[2]) : '') || fileName.replace(/\.ifc$/i, ''),
    children: [
      {
        expressId: siteEnt?.id ?? 2,
        ifcClass: 'IfcSite',
        globalId: siteEnt ? unquote(siteEnt.args[0]) : makeIfcGuid('site'),
        name: (siteEnt ? unquote(siteEnt.args[2]) : '') || 'Site',
        children: [
          {
            expressId: bldgEnt?.id ?? 3,
            ifcClass: 'IfcBuilding',
            globalId: bldgEnt ? unquote(bldgEnt.args[0]) : makeIfcGuid('bldg'),
            name: (bldgEnt ? unquote(bldgEnt.args[2]) : '') || 'Building',
            children: storeyNodes,
          },
        ],
      },
    ],
  };

  const model: BIMModel = {
    schema: 'fundi.bim.v1',
    id: newId('proj'),
    meta: {
      ...emptyMeta(),
      name: spatialTree.name,
      description: `Imported from ${fileName} (${schema})`,
    },
    storeys,
    elements,
    grids: [],
    sourceFiles: [
      {
        id: newId('src'),
        name: fileName,
        discipline: 'architectural',
        visible: true,
        placement: { offset: { x: 0, y: 0 }, rotation: 0, scale: 1 },
      },
    ],
    materials: defaultMaterials(),
    unresolved: [],
  };

  return {
    model,
    spatialTree,
    schema,
    warnings,
    elementCount: elements.length,
  };
}
