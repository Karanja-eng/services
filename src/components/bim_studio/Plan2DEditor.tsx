import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useActiveStorey, useBIMModel, useBIMStore, useProjectContext, useSelection } from '../../bim/ProjectContext';
import type {
  BIMElement,
  BeamElement,
  ColumnElement,
  DoorElement,
  RoofElement,
  SlabElement,
  SpaceElement,
  StairElement,
  Vec2,
  WallElement,
  WindowElement,
} from '../../bim/engine/bim-contract';
import { Commands, newId } from '../../bim/engine/bim-store';
import {
  constrainPoint,
  entityBounds,
  filletTwoLines,
  findHostWall,
  findObjectSnap,
  getCadState,
  hitTestCadEntity,
  mirrorEntity,
  offsetEntity,
  parseCoordinateInput,
  rotateEntity,
  scaleEntity,
  translateBIMElement,
  translateEntity,
  trimLineAgainstCutters,
  type CadDocumentState,
  type CadEntity,
  type SnapResult,
} from '../../bim/engine/cad-2d';
import { dist2, polylineLength } from '../../bim/engine/geom-core';
import { polyArea } from '../../bim/engine/geom-poly';

export type PlanToolId =
  | 'select'
  | 'line'
  | 'polyline'
  | 'rect'
  | 'polygon'
  | 'circle'
  | 'arc'
  | 'ellipse'
  | 'spline'
  | 'point'
  | 'hatch'
  | 'text'
  | 'leader'
  | 'revcloud'
  | 'dim_linear'
  | 'dim_aligned'
  | 'dim_radial'
  | 'wall'
  | 'door'
  | 'window'
  | 'column'
  | 'beam'
  | 'slab'
  | 'roof'
  | 'stair'
  | 'space'
  | 'grid'
  | 'section'
  | 'elevation'
  | 'move'
  | 'copy'
  | 'rotate'
  | 'scale'
  | 'mirror'
  | 'offset'
  | 'trim'
  | 'fillet';

export interface Plan2DEditorProps {
  activeTool: PlanToolId;
  onToolChange: (t: PlanToolId) => void;
  ortho: boolean;
  polar: boolean;
  osnap: boolean;
  showGrid: boolean;
  commandInputRef?: React.RefObject<HTMLInputElement | null>;
  onCursorMove?: (pt: Vec2) => void;
  onStatusMessage?: (msg: string) => void;
  isDark?: boolean;
  wallThickness?: number;
  wallJustification?: 'center' | 'left' | 'right';
}

interface ViewTransform {
  panX: number; // screen px of world (0,0)
  panY: number;
  zoom: number; // px per metre
}

export default function Plan2DEditor({
  activeTool,
  onToolChange,
  ortho,
  polar,
  osnap,
  showGrid,
  onCursorMove,
  onStatusMessage,
  isDark = true,
  wallThickness = 0.2,
  wallJustification = 'center',
}: Plan2DEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const store = useBIMStore();
  const { views, setViews } = useProjectContext();
  const model = useBIMModel();
  const [activeStoreyId] = useActiveStorey();
  const [selectedIds, setSelectedIds] = useSelection();

  const cad = useMemo(() => getCadState(model), [model]);
  const [view, setView] = useState<ViewTransform>({ panX: 320, panY: 340, zoom: 38 });
  const [points, setPoints] = useState<Vec2[]>([]);
  const [cursorWorld, setCursorWorld] = useState<Vec2>({ x: 0, y: 0 });
  const [snapHit, setSnapHit] = useState<SnapResult | null>(null);
  const [selectedCadIds, setSelectedCadIds] = useState<string[]>([]);
  const [boxDrag, setBoxDrag] = useState<{ start: Vec2; current: Vec2 } | null>(null);
  const [panDrag, setPanDrag] = useState<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [filletFirstId, setFilletFirstId] = useState<string | null>(null);

  const visibleLayerSet = useMemo(() => {
    const s = new Set<string>();
    for (const l of cad.layers) {
      if (l.on && !l.frozen) s.add(l.name);
    }
    return s;
  }, [cad.layers]);

  const layerColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of cad.layers) m.set(l.name, l.color);
    return m;
  }, [cad.layers]);

  const worldToScreen = useCallback(
    (p: Vec2): Vec2 => ({
      x: view.panX + p.x * view.zoom,
      y: view.panY - p.y * view.zoom,
    }),
    [view],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Vec2 => ({
      x: (sx - view.panX) / view.zoom,
      y: (view.panY - sy) / view.zoom,
    }),
    [view],
  );

  const commitCad = useCallback(
    (nextCad: CadDocumentState, label: string) => {
      const curMeta = store.getModel().meta;
      store.execute(
        Commands.updateMeta(
          {
            custom: {
              ...curMeta.custom,
              cad2d: nextCad as unknown as Record<string, never>,
            },
          },
          label,
        ),
      );
    },
    [store],
  );

  const zoomExtents = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const w = el.clientWidth || 800;
    const h = el.clientHeight || 600;
    let minX = -2, minY = -2, maxX = 12, maxY = 10;
    let has = false;
    const expand = (p: Vec2) => {
      if (!has) {
        minX = maxX = p.x;
        minY = maxY = p.y;
        has = true;
      } else {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    };
    for (const ent of cad.entities) {
      const b = entityBounds(ent);
      if (b) {
        expand(b.min);
        expand(b.max);
      }
    }
    for (const b of model.elements) {
      if (b.kind === 'wall') b.path.forEach(expand);
      else if (b.kind === 'beam') {
        expand(b.start);
        expand(b.end);
      } else if (b.kind === 'slab' || b.kind === 'roof') b.boundary.forEach(expand);
      else if (b.kind === 'column' || b.kind === 'door' || b.kind === 'window') expand(b.position);
    }
    const bw = Math.max(2, maxX - minX);
    const bh = Math.max(2, maxY - minY);
    const zoom = Math.min((w * 0.75) / bw, (h * 0.75) / bh, 120);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setView({
      zoom,
      panX: w / 2 - cx * zoom,
      panY: h / 2 + cy * zoom,
    });
  }, [cad.entities, model.elements]);

  useEffect(() => {
    const onZoomExtents = () => zoomExtents();
    window.addEventListener('fundi:zoom-extents', onZoomExtents);
    return () => window.removeEventListener('fundi:zoom-extents', onZoomExtents);
  }, [zoomExtents]);

  // Reset in-progress points on tool change
  useEffect(() => {
    setPoints([]);
    setFilletFirstId(null);
  }, [activeTool]);

  // Cancel with Escape, finish polyline/slab/roof/space with Enter, delete with Delete
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'Escape') {
        setPoints([]);
        setFilletFirstId(null);
        setSelectedIds([]);
        setSelectedCadIds([]);
        onToolChange('select');
      } else if (e.key === 'Enter' && points.length >= 2) {
        if (activeTool === 'polyline' || activeTool === 'spline' || activeTool === 'hatch' || activeTool === 'revcloud') {
          const ent: CadEntity = {
            id: newId('cad'),
            kind: activeTool === 'spline' ? 'spline' : activeTool === 'hatch' ? 'hatch' : activeTool === 'revcloud' ? 'revcloud' : 'polyline',
            layer: cad.activeLayer,
            points: [...points],
            closed: activeTool === 'hatch' || activeTool === 'revcloud',
            pattern: activeTool === 'hatch' ? 'ansi31' : undefined,
          };
          commitCad({ ...cad, entities: [...cad.entities, ent] }, `Draw ${activeTool}`);
          setPoints([]);
        } else if (activeTool === 'wall' && points.length >= 2) {
          const wall: WallElement = {
            id: newId('wall'),
            kind: 'wall',
            name: `Wall ${model.elements.filter((x) => x.kind === 'wall').length + 1}`,
            discipline: 'architectural',
            storeyId: activeStoreyId,
            layer: 'A-WALL',
            material: 'brick',
            ifcClass: 'IfcWall',
            props: {},
            confidence: 1,
            path: [...points],
            closed: false,
            thickness: wallThickness,
            height: 3.0,
            baseOffset: 0,
            justification: wallJustification,
            function: 'external',
            finishes: [],
          };
          store.execute(Commands.addElements([wall], 'Draw wall'));
          setPoints([]);
        } else if ((activeTool === 'slab' || activeTool === 'roof' || activeTool === 'space') && points.length >= 3) {
          if (activeTool === 'slab') {
            const slab: SlabElement = {
              id: newId('slab'),
              kind: 'slab',
              name: `Slab ${model.elements.filter((x) => x.kind === 'slab').length + 1}`,
              discipline: 'structural',
              storeyId: activeStoreyId,
              layer: 'S-SLAB',
              material: 'concrete',
              ifcClass: 'IfcSlab',
              props: {},
              confidence: 1,
              boundary: [...points],
              holes: [],
              thickness: 0.15,
              topZ: 0,
              structural: true,
            };
            store.execute(Commands.addElements([slab], 'Draw slab'));
          } else if (activeTool === 'roof') {
            const roof: RoofElement = {
              id: newId('roof'),
              kind: 'roof',
              name: `Roof ${model.elements.filter((x) => x.kind === 'roof').length + 1}`,
              discipline: 'architectural',
              storeyId: activeStoreyId,
              layer: 'A-ROOF',
              material: 'roofing_sheet',
              ifcClass: 'IfcRoof',
              props: {},
              confidence: 1,
              boundary: [...points],
              roofType: 'gable',
              pitchDeg: 22.5,
              overhang: 0.6,
              thickness: 0.05,
              elevation: 3.0,
              baseZ: 3.0,
            };
            store.execute(Commands.addElements([roof], 'Draw roof'));
          } else {
            const space: SpaceElement = {
              id: newId('space'),
              kind: 'space',
              name: `Room ${model.elements.filter((x) => x.kind === 'space').length + 1}`,
              discipline: 'architectural',
              storeyId: activeStoreyId,
              layer: 'A-ANNO',
              material: 'generic',
              ifcClass: 'IfcSpace',
              props: {},
              confidence: 1,
              boundary: [...points],
              holes: [],
              number: `${model.elements.filter((x) => x.kind === 'space').length + 101}`,
              label: `Room ${model.elements.filter((x) => x.kind === 'space').length + 1}`,
              area: Math.abs(polyArea(points)),
              category: 'Room',
            };
            store.execute(Commands.addElements([space], 'Create room'));
          }
          setPoints([]);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && (selectedIds.length || selectedCadIds.length)) {
        if (selectedIds.length) {
          store.execute(Commands.removeElements(selectedIds, 'Delete elements'));
          setSelectedIds([]);
        }
        if (selectedCadIds.length) {
          const rm = new Set(selectedCadIds);
          commitCad({ ...cad, entities: cad.entities.filter((x) => !rm.has(x.id)) }, 'Erase CAD entities');
          setSelectedCadIds([]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTool, activeStoreyId, cad, commitCad, model.elements, onToolChange, points, selectedCadIds, selectedIds, setSelectedIds, store, wallJustification, wallThickness]);

  const computeEffectivePoint = useCallback(
    (rawWorld: Vec2): { pt: Vec2; snap: SnapResult | null } => {
      const tolWorld = 12 / view.zoom;
      const base = points.length > 0 ? points[points.length - 1]! : null;
      const snap = osnap
        ? findObjectSnap(rawWorld, cad.entities, model, activeStoreyId, {
            enabled: true,
            endpoint: true,
            midpoint: true,
            center: true,
            intersection: true,
            perpendicular: true,
            nearest: false,
            grid: showGrid,
            gridSize: 0.5,
            toleranceWorld: tolWorld,
            fromPoint: base,
          })
        : null;
      if (snap) return { pt: snap.point, snap };
      const constrained = constrainPoint(rawWorld, base, ortho, polar);
      return { pt: constrained, snap: null };
    },
    [activeStoreyId, cad.entities, model, ortho, osnap, points, polar, showGrid, view.zoom],
  );

  const handlePlacePoint = useCallback(
    (pt: Vec2, additive = false) => {
      const storeyCount = (kind: BIMElement['kind']) => model.elements.filter((x) => x.kind === kind).length + 1;

      if (activeTool === 'select') {
        const tol = 8 / view.zoom;
        // Hit test BIM elements first
        let hitBimId: string | null = null;
        for (const el of model.elements) {
          if (el.storeyId !== activeStoreyId || el.hidden) continue;
          if (el.kind === 'column' && dist2(pt, el.position) <= Math.max(tol, el.width / 2)) hitBimId = el.id;
          else if ((el.kind === 'door' || el.kind === 'window') && dist2(pt, el.position) <= Math.max(tol, el.width / 2)) hitBimId = el.id;
          else if (el.kind === 'wall' && el.path.length >= 2) {
            for (let i = 0; i < el.path.length - 1; i++) {
              const a = el.path[i]!;
              const b = el.path[i + 1]!;
              const dx = b.x - a.x, dy = b.y - a.y;
              const l2 = dx * dx + dy * dy || 1;
              const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2));
              if (Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy)) <= Math.max(tol, el.thickness / 2)) {
                hitBimId = el.id;
                break;
              }
            }
          } else if (el.kind === 'beam') {
            const dx = el.end.x - el.start.x, dy = el.end.y - el.start.y;
            const l2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((pt.x - el.start.x) * dx + (pt.y - el.start.y) * dy) / l2));
            if (Math.hypot(pt.x - (el.start.x + t * dx), pt.y - (el.start.y + t * dy)) <= Math.max(tol, el.width / 2)) {
              hitBimId = el.id;
            }
          }
          if (hitBimId) break;
        }
        if (hitBimId) {
          const next = additive
            ? selectedIds.includes(hitBimId)
              ? selectedIds.filter((x) => x !== hitBimId)
              : [...selectedIds, hitBimId]
            : [hitBimId];
          setSelectedIds(next);
          if (!additive) setSelectedCadIds([]);
          return;
        }
        const hitCad = cad.entities.find((e) => visibleLayerSet.has(e.layer) && hitTestCadEntity(e, pt, tol));
        if (hitCad) {
          setSelectedCadIds((prev) => (additive ? (prev.includes(hitCad.id) ? prev.filter((x) => x !== hitCad.id) : [...prev, hitCad.id]) : [hitCad.id]));
          if (!additive) setSelectedIds([]);
        } else if (!additive) {
          setSelectedIds([]);
          setSelectedCadIds([]);
        }
        return;
      }

      if (activeTool === 'trim') {
        const tol = 10 / view.zoom;
        const target = cad.entities.find((e) => e.kind === 'line' && visibleLayerSet.has(e.layer) && hitTestCadEntity(e, pt, tol));
        if (!target) {
          onStatusMessage?.('Click a line segment to trim.');
          return;
        }
        const trimmed = trimLineAgainstCutters(target, cad.entities, pt);
        const nextEnts = cad.entities.flatMap((e) => (e.id === target.id ? trimmed : [e]));
        commitCad({ ...cad, entities: nextEnts }, 'Trim');
        onStatusMessage?.('Trimmed line.');
        return;
      }

      if (activeTool === 'fillet') {
        const tol = 10 / view.zoom;
        const hit = cad.entities.find((e) => e.kind === 'line' && visibleLayerSet.has(e.layer) && hitTestCadEntity(e, pt, tol));
        if (!hit) return;
        if (!filletFirstId) {
          setFilletFirstId(hit.id);
          onStatusMessage?.('Select second line to fillet...');
          return;
        }
        const first = cad.entities.find((e) => e.id === filletFirstId);
        setFilletFirstId(null);
        if (!first || first.id === hit.id) return;
        const res = filletTwoLines(first, hit, 0.3);
        if (!res) {
          onStatusMessage?.('Lines are parallel; cannot fillet.');
          return;
        }
        const nextEnts = cad.entities.map((e) => (e.id === res.e1.id ? res.e1 : e.id === res.e2.id ? res.e2 : e));
        if (res.arc) nextEnts.push(res.arc);
        commitCad({ ...cad, entities: nextEnts }, 'Fillet');
        onStatusMessage?.('Fillet applied (R=0.30m).');
        return;
      }

      if (activeTool === 'offset') {
        const tol = 10 / view.zoom;
        const hit = cad.entities.find((e) => visibleLayerSet.has(e.layer) && hitTestCadEntity(e, pt, tol));
        if (hit) {
          const off = offsetEntity(hit, 0.5, pt);
          if (off) {
            commitCad({ ...cad, entities: [...cad.entities, { ...off, id: newId('cad') }] }, 'Offset 0.5m');
            onStatusMessage?.('Offset created (0.50m).');
          }
        }
        return;
      }

      if (activeTool === 'point') {
        commitCad({ ...cad, entities: [...cad.entities, { id: newId('cad'), kind: 'point', layer: cad.activeLayer, position: pt }] }, 'Draw point');
        return;
      }

      if (activeTool === 'text') {
        const label = window.prompt('Annotation text:', 'NOTE') ?? '';
        if (!label.trim()) return;
        commitCad(
          { ...cad, entities: [...cad.entities, { id: newId('cad'), kind: 'text', layer: 'A-ANNO', position: pt, text: label, height: 0.35 }] },
          'Add text',
        );
        return;
      }

      if (activeTool === 'column') {
        const col: ColumnElement = {
          id: newId('col'),
          kind: 'column',
          name: `C${storeyCount('column')}`,
          discipline: 'structural',
          storeyId: activeStoreyId,
          layer: 'S-COLS',
          material: 'concrete',
          ifcClass: 'IfcColumn',
          props: {},
          confidence: 1,
          position: pt,
          rotation: 0,
          shape: 'rect',
          width: 0.3,
          depth: 0.3,
          height: 3.0,
          baseOffset: 0,
          structural: true,
          flangeThickness: 0.015,
          webThickness: 0.01,
        };
        store.execute(Commands.addElements([col], 'Place column'));
        setSelectedIds([col.id]);
        return;
      }

      if (activeTool === 'stair') {
        const stair: StairElement = {
          id: newId('stair'),
          kind: 'stair',
          name: `Stair ${storeyCount('stair')}`,
          discipline: 'architectural',
          storeyId: activeStoreyId,
          layer: 'A-WALL',
          material: 'concrete',
          ifcClass: 'IfcStair',
          props: {},
          confidence: 1,
          position: pt,
          origin: pt,
          rotation: 0,
          direction: 1,
          width: 1.2,
          length: 3.2,
          risers: 16,
          riserHeight: 0.1875,
          treadDepth: 0.25,
          height: 3.0,
          baseOffset: 0,
          baseZ: 0,
          stairType: 'straight',
          shape: 'straight',
          flightSplit: 0.5,
          landingDepth: 1.0,
          turn: 1,
          waist: 0.15,
          handrail: true,
          familyId: 'stair.straight',
        };
        store.execute(Commands.addElements([stair], 'Place stair'));
        setSelectedIds([stair.id]);
        return;
      }

      if (activeTool === 'door' || activeTool === 'window') {
        const host = findHostWall(pt, model, activeStoreyId, 1.0);
        if (!host) {
          onStatusMessage?.(`Click near a wall to host ${activeTool}.`);
          return;
        }
        if (activeTool === 'door') {
          const door: DoorElement = {
            id: newId('door'),
            kind: 'door',
            name: `D${storeyCount('door')}`,
            discipline: 'architectural',
            storeyId: activeStoreyId,
            layer: 'A-DOOR',
            material: 'timber',
            ifcClass: 'IfcDoor',
            props: {},
            confidence: 1,
            hostWallId: host.wall.id,
            distance: host.distance,
            position: host.position,
            rotation: host.rotation,
            width: 0.9,
            height: 2.1,
            sillHeight: 0,
            frameWidth: 0.05,
            frameDepth: 0.12,
            swingSide: 1,
            hinge: 'left',
            familyId: 'door.single',
            operation: 'single',
          };
          store.execute(Commands.addElements([door], 'Place door'));
          setSelectedIds([door.id]);
        } else {
          const win: WindowElement = {
            id: newId('win'),
            kind: 'window',
            name: `W${storeyCount('window')}`,
            discipline: 'architectural',
            storeyId: activeStoreyId,
            layer: 'A-WIND',
            material: 'glass',
            ifcClass: 'IfcWindow',
            props: {},
            confidence: 1,
            hostWallId: host.wall.id,
            distance: host.distance,
            position: host.position,
            rotation: host.rotation,
            width: 1.2,
            height: 1.2,
            sillHeight: 0.9,
            frameWidth: 0.05,
            frameDepth: 0.1,
            swingSide: 1,
            hinge: 'left',
            panes: 2,
            familyId: 'window.casement',
            operation: 'casement',
          };
          store.execute(Commands.addElements([win], 'Place window'));
          setSelectedIds([win.id]);
        }
        return;
      }

      // Multi-point tools
      const nextPts = [...points, pt];

      // 2-point CAD & BIM tools
      if (nextPts.length === 2) {
        const [p0, p1] = [nextPts[0]!, nextPts[1]!];
        if (activeTool === 'line' || activeTool === 'leader') {
          commitCad(
            { ...cad, entities: [...cad.entities, { id: newId('cad'), kind: activeTool, layer: cad.activeLayer, a: p0, b: p1 }] },
            `Draw ${activeTool}`,
          );
          setPoints([]);
          return;
        }
        if (activeTool === 'dim_linear' || activeTool === 'dim_aligned') {
          commitCad(
            {
              ...cad,
              entities: [
                ...cad.entities,
                {
                  id: newId('cad'),
                  kind: 'dimension',
                  layer: 'A-DIMS',
                  a: p0,
                  b: p1,
                  dimKind: activeTool === 'dim_linear' ? 'linear' : 'aligned',
                  dimOffset: 0.6,
                },
              ],
            },
            'Add dimension',
          );
          setPoints([]);
          return;
        }
        if (activeTool === 'rect') {
          const pts: Vec2[] = [p0, { x: p1.x, y: p0.y }, p1, { x: p0.x, y: p1.y }];
          commitCad(
            { ...cad, entities: [...cad.entities, { id: newId('cad'), kind: 'rect', layer: cad.activeLayer, points: pts, closed: true }] },
            'Draw rectangle',
          );
          setPoints([]);
          return;
        }
        if (activeTool === 'circle' || activeTool === 'ellipse') {
          const r = Math.max(0.05, dist2(p0, p1));
          commitCad(
            {
              ...cad,
              entities: [
                ...cad.entities,
                { id: newId('cad'), kind: activeTool, layer: cad.activeLayer, center: p0, radius: r, radiusY: activeTool === 'ellipse' ? r * 0.6 : r },
              ],
            },
            `Draw ${activeTool}`,
          );
          setPoints([]);
          return;
        }
        if (activeTool === 'polygon') {
          const r = Math.max(0.1, dist2(p0, p1));
          const sides = 6;
          const pts: Vec2[] = Array.from({ length: sides }, (_, i) => {
            const a = (i * 2 * Math.PI) / sides;
            return { x: p0.x + Math.cos(a) * r, y: p0.y + Math.sin(a) * r };
          });
          commitCad(
            { ...cad, entities: [...cad.entities, { id: newId('cad'), kind: 'polyline', layer: cad.activeLayer, points: pts, closed: true }] },
            'Draw polygon',
          );
          setPoints([]);
          return;
        }
        if (activeTool === 'wall') {
          const wall: WallElement = {
            id: newId('wall'),
            kind: 'wall',
            name: `Wall ${storeyCount('wall')}`,
            discipline: 'architectural',
            storeyId: activeStoreyId,
            layer: 'A-WALL',
            material: 'brick',
            ifcClass: 'IfcWall',
            props: {},
            confidence: 1,
            path: [p0, p1],
            closed: false,
            thickness: wallThickness,
            height: 3.0,
            baseOffset: 0,
            justification: wallJustification,
            function: 'external',
            finishes: [],
          };
          store.execute(Commands.addElements([wall], 'Draw wall'));
          setSelectedIds([wall.id]);
          setPoints([]);
          return;
        }
        if (activeTool === 'beam') {
          const beam: BeamElement = {
            id: newId('beam'),
            kind: 'beam',
            name: `B${storeyCount('beam')}`,
            discipline: 'structural',
            storeyId: activeStoreyId,
            layer: 'S-BEAM',
            material: 'concrete',
            ifcClass: 'IfcBeam',
            props: {},
            confidence: 1,
            start: p0,
            end: p1,
            width: 0.25,
            depth: 0.45,
            topZ: 3.0,
            structural: true,
            profile: 'rect',
            flangeWidth: 0.25,
            flangeThickness: 0.015,
            webThickness: 0.01,
          };
          store.execute(Commands.addElements([beam], 'Draw beam'));
          setSelectedIds([beam.id]);
          setPoints([]);
          return;
        }
        if (activeTool === 'grid') {
          const axis = Math.abs(p1.x - p0.x) >= Math.abs(p1.y - p0.y) ? 'Y' : 'X';
          const label = axis === 'X' ? String.fromCharCode(65 + model.grids.length) : String(model.grids.length + 1);
          store.execute(Commands.addGrid({ id: newId('grid'), label, axis, start: p0, end: p1 }, 'Add grid line'));
          setPoints([]);
          return;
        }
        if (activeTool === 'section' || activeTool === 'elevation') {
          const id = newId(activeTool === 'section' ? 'sec' : 'elev');
          const label = `${activeTool === 'section' ? 'Section' : 'Elevation'} ${views.sections.length + views.elevations.length + 1}`;
          if (activeTool === 'section') {
            setViews((v) => ({
              ...v,
              sections: [...v.sections, { id, name: label, a: p0, b: p1, depth: 8 }],
              tabs: [...v.tabs, { id: `tab-${id}`, kind: 'section', label, defId: id }],
            }));
          } else {
            setViews((v) => ({
              ...v,
              elevations: [...v.elevations, { id, name: label, direction: 'N' }],
              tabs: [...v.tabs, { id: `tab-${id}`, kind: 'elevation', label, defId: id }],
            }));
          }
          onStatusMessage?.(`Created ${label}.`);
          setPoints([]);
          return;
        }
        if (activeTool === 'move' || activeTool === 'copy' || activeTool === 'rotate' || activeTool === 'scale' || activeTool === 'mirror') {
          const delta = { x: p1.x - p0.x, y: p1.y - p0.y };
          const angle = Math.atan2(delta.y, delta.x);
          const factor = Math.max(0.1, dist2(p0, p1) / 2);

          if (selectedIds.length) {
            if (activeTool === 'move') {
              const patches = selectedIds
                .map((id) => model.elements.find((e) => e.id === id))
                .filter((e): e is BIMElement => Boolean(e))
                .map((e) => ({ id: e.id, patch: translateBIMElement(e, delta) }));
              if (patches.length) store.execute(Commands.updateElements(patches, 'Move elements'));
            } else if (activeTool === 'copy') {
              const copies = selectedIds
                .map((id) => model.elements.find((e) => e.id === id))
                .filter((e): e is BIMElement => Boolean(e))
                .map((e) => ({ ...e, ...translateBIMElement(e, delta), id: newId(e.kind) } as BIMElement));
              if (copies.length) store.execute(Commands.addElements(copies, 'Copy elements'));
            }
          }
          if (selectedCadIds.length) {
            const selSet = new Set(selectedCadIds);
            let nextEnts = [...cad.entities];
            if (activeTool === 'copy') {
              const clones = nextEnts.filter((e) => selSet.has(e.id)).map((e) => ({ ...translateEntity(e, delta), id: newId('cad') }));
              nextEnts = [...nextEnts, ...clones];
            } else {
              nextEnts = nextEnts.map((e) => {
                if (!selSet.has(e.id)) return e;
                if (activeTool === 'move') return translateEntity(e, delta);
                if (activeTool === 'rotate') return rotateEntity(e, p0, angle);
                if (activeTool === 'scale') return scaleEntity(e, p0, factor);
                if (activeTool === 'mirror') return mirrorEntity(e, p0, p1);
                return e;
              });
            }
            commitCad({ ...cad, entities: nextEnts }, activeTool);
          }
          setPoints([]);
          return;
        }
      }

      // 3-point arc
      if (activeTool === 'arc' && nextPts.length === 3) {
        const [c, s, e] = [nextPts[0]!, nextPts[1]!, nextPts[2]!];
        const r = Math.max(0.05, dist2(c, s));
        commitCad(
          {
            ...cad,
            entities: [
              ...cad.entities,
              {
                id: newId('cad'),
                kind: 'arc',
                layer: cad.activeLayer,
                center: c,
                radius: r,
                startAngle: Math.atan2(s.y - c.y, s.x - c.x),
                endAngle: Math.atan2(e.y - c.y, e.x - c.x),
              },
            ],
          },
          'Draw arc',
        );
        setPoints([]);
        return;
      }

      setPoints(nextPts);
    },
    [
      activeStoreyId,
      activeTool,
      cad,
      commitCad,
      filletFirstId,
      model,
      onStatusMessage,
      points,
      selectedCadIds,
      selectedIds,
      setSelectedIds,
      setViews,
      store,
      views.elevations.length,
      views.sections.length,
      visibleLayerSet,
      wallJustification,
      wallThickness,
    ],
  );

  // Listen to typed coordinate / command line submissions
  useEffect(() => {
    const onCoord = (ev: Event) => {
      const raw = (ev as CustomEvent<string>).detail;
      const base = points.length > 0 ? points[points.length - 1]! : null;
      const parsed = parseCoordinateInput(raw, base);
      if (parsed) {
        handlePlacePoint(parsed);
      }
    };
    window.addEventListener('fundi:cad-coord', onCoord);
    return () => window.removeEventListener('fundi:cad-coord', onCoord);
  }, [handlePlacePoint, points]);

  // Draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = isDark ? '#0b1120' : '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    // Grid
    if (showGrid) {
      const step = view.zoom >= 20 ? 1 : 5;
      const tl = screenToWorld(0, 0);
      const br = screenToWorld(w, h);
      const x0 = Math.floor(tl.x / step) * step;
      const x1 = Math.ceil(br.x / step) * step;
      const y0 = Math.floor(br.y / step) * step;
      const y1 = Math.ceil(tl.y / step) * step;
      ctx.lineWidth = 1;
      for (let x = x0; x <= x1; x += step) {
        const sx = worldToScreen({ x, y: 0 }).x;
        ctx.strokeStyle = x === 0 ? '#ef444466' : isDark ? '#1e293b' : '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.stroke();
      }
      for (let y = y0; y <= y1; y += step) {
        const sy = worldToScreen({ x: 0, y }).y;
        ctx.strokeStyle = y === 0 ? '#22c55e66' : isDark ? '#1e293b' : '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
        ctx.stroke();
      }
    }

    // Structural grids
    for (const g of model.grids) {
      const a = worldToScreen(g.start);
      const b = worldToScreen(g.end);
      ctx.save();
      ctx.strokeStyle = '#64748b';
      ctx.setLineDash([8, 4, 2, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.label, a.x, a.y);
      ctx.restore();
    }

    // CAD 2D Entities
    for (const ent of cad.entities) {
      if (!visibleLayerSet.has(ent.layer)) continue;
      const isSel = selectedCadIds.includes(ent.id);
      const stroke = isSel ? '#38bdf8' : ent.color || layerColorMap.get(ent.layer) || '#e2e8f0';
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.fillStyle = stroke;
      ctx.lineWidth = isSel ? 2 : Math.max(1, (ent.lineweight ?? 0.25) * 3);
      if (ent.linetype === 'dashed') ctx.setLineDash([6, 4]);
      else if (ent.linetype === 'centre') ctx.setLineDash([8, 3, 2, 3]);

      if ((ent.kind === 'line' || ent.kind === 'leader') && ent.a && ent.b) {
        const a = worldToScreen(ent.a);
        const b = worldToScreen(ent.b);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (ent.kind === 'dimension' && ent.a && ent.b) {
        const a = worldToScreen(ent.a);
        const b = worldToScreen(ent.b);
        ctx.strokeStyle = isSel ? '#38bdf8' : '#22c55e';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        ctx.fillStyle = '#22c55e';
        ctx.font = '11px monospace';
        ctx.fillText(`${dist2(ent.a, ent.b).toFixed(2)}m`, mid.x + 4, mid.y - 6);
      } else if ((ent.kind === 'polyline' || ent.kind === 'rect' || ent.kind === 'hatch' || ent.kind === 'revcloud' || ent.kind === 'spline') && ent.points?.length) {
        ctx.beginPath();
        ent.points.forEach((p, idx) => {
          const sp = worldToScreen(p);
          if (idx === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        if (ent.closed) ctx.closePath();
        if (ent.kind === 'hatch') {
          ctx.fillStyle = `${stroke}33`;
          ctx.fill();
        }
        ctx.stroke();
      } else if ((ent.kind === 'circle' || ent.kind === 'arc') && ent.center && ent.radius) {
        const c = worldToScreen(ent.center);
        ctx.beginPath();
        if (ent.kind === 'circle') {
          ctx.arc(c.x, c.y, ent.radius * view.zoom, 0, Math.PI * 2);
        } else {
          ctx.arc(c.x, c.y, ent.radius * view.zoom, -(ent.endAngle ?? Math.PI), -(ent.startAngle ?? 0));
        }
        ctx.stroke();
      } else if (ent.kind === 'ellipse' && ent.center && ent.radius) {
        const c = worldToScreen(ent.center);
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, ent.radius * view.zoom, (ent.radiusY ?? ent.radius * 0.6) * view.zoom, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (ent.kind === 'text' && ent.position) {
        const p = worldToScreen(ent.position);
        ctx.font = `${Math.max(10, (ent.height ?? 0.35) * view.zoom)}px sans-serif`;
        ctx.fillText(ent.text ?? '', p.x, p.y);
      } else if (ent.kind === 'point' && ent.position) {
        const p = worldToScreen(ent.position);
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
      ctx.restore();
    }

    // BIM Elements on active storey
    for (const el of model.elements) {
      if (el.storeyId !== activeStoreyId || el.hidden) continue;
      const isSel = selectedIds.includes(el.id);
      ctx.save();
      if (el.kind === 'slab') {
        ctx.fillStyle = isSel ? '#38bdf833' : '#a855f722';
        ctx.strokeStyle = isSel ? '#38bdf8' : '#a855f7';
        ctx.lineWidth = isSel ? 2 : 1.2;
        ctx.beginPath();
        el.boundary.forEach((p, i) => {
          const sp = worldToScreen(p);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (el.kind === 'space') {
        ctx.fillStyle = isSel ? '#22c55e33' : '#22c55e14';
        ctx.strokeStyle = isSel ? '#38bdf8' : '#22c55e88';
        ctx.beginPath();
        el.boundary.forEach((p, i) => {
          const sp = worldToScreen(p);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (el.boundary.length) {
          const cx = el.boundary.reduce((s, p) => s + p.x, 0) / el.boundary.length;
          const cy = el.boundary.reduce((s, p) => s + p.y, 0) / el.boundary.length;
          const sc = worldToScreen({ x: cx, y: cy });
          ctx.fillStyle = '#22c55e';
          ctx.font = '11px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${el.label} (${el.area.toFixed(1)} m²)`, sc.x, sc.y);
        }
      } else if (el.kind === 'wall' && el.path.length >= 2) {
        ctx.strokeStyle = isSel ? '#38bdf8' : isDark ? '#f8fafc' : '#0f172a';
        ctx.lineWidth = Math.max(3, el.thickness * view.zoom);
        ctx.lineCap = 'square';
        ctx.beginPath();
        el.path.forEach((p, i) => {
          const sp = worldToScreen(p);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        if (el.closed) ctx.closePath();
        ctx.stroke();
      } else if (el.kind === 'beam') {
        const a = worldToScreen(el.start);
        const b = worldToScreen(el.end);
        ctx.strokeStyle = isSel ? '#38bdf8' : '#fb923c';
        ctx.lineWidth = Math.max(2, el.width * view.zoom);
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (el.kind === 'column') {
        const c = worldToScreen(el.position);
        const cw = Math.max(6, el.width * view.zoom);
        const ch = Math.max(6, el.depth * view.zoom);
        ctx.fillStyle = isSel ? '#38bdf8' : '#ef4444';
        ctx.fillRect(c.x - cw / 2, c.y - ch / 2, cw, ch);
      } else if (el.kind === 'door') {
        const c = worldToScreen(el.position);
        const dw = el.width * view.zoom;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(-el.rotation);
        ctx.strokeStyle = isSel ? '#38bdf8' : '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-dw / 2, 0);
        ctx.lineTo(-dw / 2, -dw);
        ctx.arc(-dw / 2, 0, dw, -Math.PI / 2, 0);
        ctx.stroke();
        ctx.restore();
      } else if (el.kind === 'window') {
        const c = worldToScreen(el.position);
        const ww = el.width * view.zoom;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(-el.rotation);
        ctx.strokeStyle = isSel ? '#38bdf8' : '#38bdf8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-ww / 2, 0);
        ctx.lineTo(ww / 2, 0);
        ctx.stroke();
        ctx.restore();
      } else if (el.kind === 'roof') {
        ctx.strokeStyle = isSel ? '#38bdf8' : '#94a3b8';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        el.boundary.forEach((p, i) => {
          const sp = worldToScreen(p);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.stroke();
      } else if (el.kind === 'stair') {
        const c = worldToScreen(el.position);
        const sw = el.width * view.zoom;
        const sl = el.length * view.zoom;
        ctx.strokeStyle = isSel ? '#38bdf8' : '#eab308';
        ctx.strokeRect(c.x - sw / 2, c.y - sl / 2, sw, sl);
      }
      ctx.restore();
    }

    // Rubber-band preview
    if (points.length > 0 && activeTool !== 'select') {
      const p0 = worldToScreen(points[0]!);
      const cur = worldToScreen(cursorWorld);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = 1.5;
      if (activeTool === 'rect' && points.length === 1) {
        ctx.strokeRect(Math.min(p0.x, cur.x), Math.min(p0.y, cur.y), Math.abs(cur.x - p0.x), Math.abs(cur.y - p0.y));
      } else if ((activeTool === 'circle' || activeTool === 'ellipse') && points.length === 1) {
        const r = Math.hypot(cur.x - p0.x, cur.y - p0.y);
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        points.forEach((p, i) => {
          const sp = worldToScreen(p);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.lineTo(cur.x, cur.y);
        ctx.stroke();
      }
      const lastW = points[points.length - 1]!;
      const len = dist2(lastW, cursorWorld);
      const ang = ((Math.atan2(cursorWorld.y - lastW.y, cursorWorld.x - lastW.x) * 180) / Math.PI).toFixed(1);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '11px monospace';
      ctx.fillText(`${len.toFixed(2)}m ∠${ang}°`, cur.x + 10, cur.y - 10);
      ctx.restore();
    }

    // Window / Crossing selection box
    if (boxDrag) {
      const s = worldToScreen(boxDrag.start);
      const c = worldToScreen(boxDrag.current);
      const crossing = boxDrag.current.x < boxDrag.start.x;
      ctx.save();
      ctx.fillStyle = crossing ? '#22c55e22' : '#3b82f622';
      ctx.strokeStyle = crossing ? '#22c55e' : '#3b82f6';
      if (crossing) ctx.setLineDash([5, 3]);
      ctx.fillRect(Math.min(s.x, c.x), Math.min(s.y, c.y), Math.abs(c.x - s.x), Math.abs(c.y - s.y));
      ctx.strokeRect(Math.min(s.x, c.x), Math.min(s.y, c.y), Math.abs(c.x - s.x), Math.abs(c.y - s.y));
      ctx.restore();
    }

    // Visible OSNAP marker
    if (snapHit) {
      const sp = worldToScreen(snapHit.point);
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      if (snapHit.kind === 'endpoint') {
        ctx.strokeRect(sp.x - 5, sp.y - 5, 10, 10);
      } else if (snapHit.kind === 'midpoint') {
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y - 6);
        ctx.lineTo(sp.x + 6, sp.y + 5);
        ctx.lineTo(sp.x - 6, sp.y + 5);
        ctx.closePath();
        ctx.stroke();
      } else if (snapHit.kind === 'center') {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(sp.x - 5, sp.y - 5);
        ctx.lineTo(sp.x + 5, sp.y + 5);
        ctx.moveTo(sp.x + 5, sp.y - 5);
        ctx.lineTo(sp.x - 5, sp.y + 5);
        ctx.stroke();
      }
      ctx.fillStyle = '#f59e0b';
      ctx.font = '10px sans-serif';
      ctx.fillText(snapHit.kind, sp.x + 8, sp.y - 6);
      ctx.restore();
    }
  }, [
    activeStoreyId,
    activeTool,
    boxDrag,
    cad.entities,
    cursorWorld,
    isDark,
    layerColorMap,
    model.elements,
    model.grids,
    points,
    screenToWorld,
    selectedCadIds,
    selectedIds,
    showGrid,
    snapHit,
    view,
    visibleLayerSet,
    worldToScreen,
  ]);

  const getLocalXY = (e: React.MouseEvent<HTMLCanvasElement>): Vec2 => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden select-none" data-testid="plan-2d-editor">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-crosshair"
        onMouseDown={(e) => {
          const sx = getLocalXY(e);
          if (e.button === 1 || (e.button === 0 && e.altKey)) {
            setPanDrag({ x: sx.x, y: sx.y, panX: view.panX, panY: view.panY });
            return;
          }
          if (e.button !== 0) return;
          const raw = screenToWorld(sx.x, sx.y);
          const { pt } = computeEffectivePoint(raw);
          if (activeTool === 'select' && e.shiftKey) {
            setBoxDrag({ start: raw, current: raw });
            return;
          }
          handlePlacePoint(pt, e.ctrlKey || e.metaKey);
        }}
        onMouseMove={(e) => {
          const sx = getLocalXY(e);
          if (panDrag) {
            setView((v) => ({ ...v, panX: panDrag.panX + (sx.x - panDrag.x), panY: panDrag.panY + (sx.y - panDrag.y) }));
            return;
          }
          const raw = screenToWorld(sx.x, sx.y);
          if (boxDrag) {
            setBoxDrag({ ...boxDrag, current: raw });
            return;
          }
          const { pt, snap } = computeEffectivePoint(raw);
          setCursorWorld(pt);
          setSnapHit(snap);
          onCursorMove?.(pt);
        }}
        onMouseUp={() => {
          if (panDrag) setPanDrag(null);
          if (boxDrag) {
            const minX = Math.min(boxDrag.start.x, boxDrag.current.x);
            const maxX = Math.max(boxDrag.start.x, boxDrag.current.x);
            const minY = Math.min(boxDrag.start.y, boxDrag.current.y);
            const maxY = Math.max(boxDrag.start.y, boxDrag.current.y);
            const hits: string[] = [];
            for (const el of model.elements) {
              if (el.storeyId !== activeStoreyId || el.hidden) continue;
              const p =
                el.kind === 'column' || el.kind === 'door' || el.kind === 'window'
                  ? el.position
                  : el.kind === 'wall'
                    ? el.path[0]
                    : el.kind === 'beam'
                      ? el.start
                      : null;
              if (p && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) hits.push(el.id);
            }
            setSelectedIds(hits);
            setBoxDrag(null);
          }
        }}
        onDoubleClick={() => {
          if (points.length >= 2 && (activeTool === 'polyline' || activeTool === 'wall')) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
          }
        }}
        onWheel={(e) => {
          const sx = getLocalXY(e);
          const before = screenToWorld(sx.x, sx.y);
          const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
          const nextZoom = Math.max(4, Math.min(400, view.zoom * factor));
          setView({
            zoom: nextZoom,
            panX: sx.x - before.x * nextZoom,
            panY: sx.y + before.y * nextZoom,
          });
        }}
      />
      {/* Overlay hint for multi-point tools */}
      {points.length > 0 && (
        <div className="pointer-events-none absolute left-2 top-2 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-sky-300">
          {activeTool}: {points.length} pt(s) — Click next point, Enter to finish, Esc to cancel
        </div>
      )}
    </div>
  );
}
