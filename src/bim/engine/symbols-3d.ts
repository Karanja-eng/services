import type { BIMElement, BIMModel, MeshData, Vec2, Vec3, WallElement } from './bim-contract';
import { angleOf, bulgePolyline, m4FromTRS, pointAtDistance } from './geom-core';
import { meshTransform } from './geom-mesh';
import { getFamily, mirrorGeo, type FamilyBuildParams, type FamilyDef, type FamilyPart } from './families-3d';
export type GeoCache = Map<FamilyDef, Map<string, FamilyPart[]>>;
interface Placed { def: FamilyDef; params: FamilyBuildParams; pos: Vec3; rot: number; mirrored: boolean }
const fin = (v: number, d: number): number => (Number.isFinite(v) ? v : d);
const size = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, 100) : d);
function hostPose(w: WallElement, distance: number): { point: Vec2; rot: number } | null {
  if (w.path.length < 2) return null;
  const pts = bulgePolyline(w.path, w.bulges, w.closed);
  const at = pointAtDistance(pts, fin(distance, 0), w.closed), t = at.tangent;
  const k = (w.justification === 'left' ? -0.5 : w.justification === 'right' ? 0.5 : 0) * fin(w.thickness, 0), l = Math.hypot(t.x, t.y) || 1;
  return { point: { x: at.point.x - (t.y / l) * k, y: at.point.y + (t.x / l) * k }, rot: angleOf(t) };
}
function place(el: BIMElement, model: BIMModel): Placed | null {
  const base = fin(model.storeys.find(s => s.id === el.storeyId)?.elevation ?? 0, 0);
  const dims = (def: FamilyDef, w: unknown, d: unknown, h: unknown): FamilyBuildParams =>
    ({ width: size(w, def.defaults.width), depth: size(d, def.defaults.depth), height: size(h, def.defaults.height), props: el.props });
  if (el.kind === 'door' || el.kind === 'window') {
    const def = getFamily(el.familyId) ?? getFamily(`${el.kind}.${el.operation}`);
    if (!def) return null;
    const host = el.hostWallId === null ? undefined : model.elements.find((e): e is WallElement => e.kind === 'wall' && e.id === el.hostWallId);
    const pose = host ? hostPose(host, el.distance) : null;
    const p = pose?.point ?? el.position, thick = size(host?.thickness, size(el.frameDepth, def.defaults.depth));
    const params: FamilyBuildParams = { ...dims(def, el.width, thick, el.height), wallThickness: thick, operation: el.operation, hinge: el.hinge, swingSide: el.swingSide,
      ...(el.kind === 'window' ? { panes: el.panes } : {}), props: { ...el.props, frameWidth: size(el.frameWidth, el.kind === 'door' ? 0.05 : 0.06) } };
    return { def, params, pos: { x: p.x, y: p.y, z: base + fin(el.sillHeight, 0) }, rot: pose?.rot ?? el.rotation, mirrored: el.props.mirrored === true };
  }
  if (el.kind === 'stair') {
    const def = getFamily(`stair.${el.shape}`);
    if (!def) return null;
    const params: FamilyBuildParams = { ...dims(def, el.width, undefined, el.risers * el.riserHeight), shape: el.shape, turn: el.turn, risers: el.risers,
      riserHeight: el.riserHeight, treadDepth: el.treadDepth, flightSplit: el.flightSplit, landingDepth: el.landingDepth, waist: el.waist, handrail: el.handrail };
    return { def, params, pos: { x: el.origin.x, y: el.origin.y, z: base + fin(el.baseZ, 0) }, rot: el.direction - Math.PI / 2, mirrored: false };
  }
  if (el.kind === 'furniture') {
    const def = getFamily(el.familyId) ?? getFamily('furn.table_dining');
    return def ? { def, params: dims(def, el.width, el.depth, el.height), pos: { x: el.position.x, y: el.position.y, z: base + fin(el.z, 0) }, rot: el.rotation, mirrored: el.mirrored } : null;
  }
  if (el.kind === 'mep_fixture') {
    const def = getFamily(el.familyId) ?? getFamily(el.fixtureType) ?? getFamily('elec.junction_box');
    return def ? { def, params: dims(def, el.props.width, el.props.depth, el.props.height), pos: { x: el.position.x, y: el.position.y, z: base + fin(el.position.z, 0) }, rot: el.rotation, mirrored: el.props.mirrored === true } : null;
  }
  return null;
}
export function buildFamilyMeshes(el: BIMElement, model: BIMModel, cache: GeoCache = new Map()): MeshData[] {
  try {
    const at = place(el, model);
    if (!at || !Number.isFinite(at.pos.x) || !Number.isFinite(at.pos.y)) return [];
    const key = JSON.stringify(at.params, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v));
    const byDef = cache.get(at.def) ?? new Map<string, FamilyPart[]>();
    cache.set(at.def, byDef);
    const parts = byDef.get(key) ?? at.def.build(at.params);
    byDef.set(key, parts);
    const t = m4FromTRS(at.pos, fin(at.rot, 0));
    return parts.filter(p => p.geo.indices.length > 0 && p.geo.positions.every(Number.isFinite) && p.geo.normals.every(Number.isFinite))
      .map(p => ({ ...meshTransform(at.mirrored ? mirrorGeo(p.geo, 0) : p.geo, t), elementId: el.id, materialId: p.materialId, part: p.part }));
  } catch {
    return [];
  }
}