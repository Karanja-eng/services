// Fundi Studio BIM Engine Contract — v1.0 + v1.1 (ProxyElement) + v1.2 (SiteModel) + v1.3 (SiteSurface) + v1.4 (Calibration & Attestation) + v1.5 (SiteGeotech)
export const BIM_CONTRACT_VERSION = '1.5';

export type Id = string;

export interface Vec2 { x: number; y: number; z?: number }
export interface Vec3 { x: number; y: number; z: number }
export interface Box2 { min: Vec2; max: Vec2 }
export interface Box3 { min: Vec3; max: Vec3 }
export type Mat4 = number[]; // 16 elements, column-major
export type Affine2 = [number, number, number, number, number, number]; // [a, b, c, d, tx, ty]

export interface Polygon {
  outer: Vec2[];
  holes: Vec2[][];
}

export type Discipline = 'architectural' | 'structural' | 'mep' | 'electrical' | 'plumbing' | 'hvac' | 'fire' | 'site' | 'annotation';
export type MaterialId = string;
export type PropValue = string | number | boolean | null | PropValue[] | { [k: string]: PropValue };

export const FAMILY_IDS = [
  'door.single', 'door.double', 'door.sliding', 'door.folding', 'door.revolving', 'door.opening',
  'window.fixed', 'window.casement', 'window.sliding', 'window.awning', 'window.double_hung', 'window.opening',
  'stair.straight', 'stair.L', 'stair.U',
  'furn.bed_single', 'furn.bed_double', 'furn.desk', 'furn.chair', 'furn.sofa', 'furn.table_dining',
  'furn.wardrobe', 'furn.kitchen_counter', 'furn.cooker', 'furn.fridge',
  'san.wc', 'san.basin', 'san.shower', 'san.bath', 'san.sink', 'san.urinal', 'san.tap', 'san.floor_drain',
  'elec.socket', 'elec.socket_double', 'elec.switch', 'elec.switch_2gang', 'elec.light_ceiling', 'elec.light_wall',
  'elec.db_board', 'elec.fan', 'elec.junction_box', 'elec.data_point',
  'hvac.diffuser', 'hvac.split_ac', 'hvac.extract_fan',
  'fire.sprinkler', 'fire.extinguisher', 'fire.smoke_detector',
] as const;

export type FamilyId = (typeof FAMILY_IDS)[number];

export interface FinishLayer {
  side: 'left' | 'right';
  material: MaterialId;
  thickness: number;
}

export type ElementKind =
  | 'wall' | 'door' | 'window' | 'column' | 'beam' | 'slab'
  | 'roof' | 'stair' | 'space' | 'furniture' | 'mep_fixture' | 'mep_segment'
  | 'proxy';

export interface BaseElement {
  id: Id;
  kind: ElementKind;
  name: string;
  discipline: Discipline;
  storeyId: Id;
  layer: string;
  material: MaterialId;
  ifcClass: string;
  props: Record<string, PropValue>;
  confidence: number;
  source?: { fileId: Id; handle?: string };
  hidden?: boolean;
  locked?: boolean;
}

export interface WallElement extends BaseElement {
  kind: 'wall';
  path: Vec2[];
  bulges?: number[];
  closed: boolean;
  thickness: number;
  height: number;
  baseOffset: number;
  justification: 'center' | 'left' | 'right';
  function: 'external' | 'internal' | 'partition' | 'retaining' | 'load_bearing';
  finishes: FinishLayer[];
}

export interface DoorElement extends BaseElement {
  kind: 'door';
  hostWallId: Id;
  distance: number;
  position: Vec2;
  rotation: number;
  width: number;
  height: number;
  sillHeight: number;
  frameWidth: number;
  frameDepth: number;
  swingSide: 1 | -1;
  hinge: 'left' | 'right';
  familyId: FamilyId;
  operation: 'single' | 'double' | 'sliding' | 'folding' | 'revolving' | 'opening';
}

export interface WindowElement extends BaseElement {
  kind: 'window';
  hostWallId: Id;
  distance: number;
  position: Vec2;
  rotation: number;
  width: number;
  height: number;
  sillHeight: number;
  frameWidth: number;
  frameDepth: number;
  swingSide: 1 | -1;
  hinge: 'left' | 'right';
  panes: number;
  familyId: FamilyId;
  operation: 'fixed' | 'casement' | 'sliding' | 'awning' | 'double_hung' | 'opening';
}

export interface ColumnElement extends BaseElement {
  kind: 'column';
  position: Vec2;
  rotation: number;
  shape: 'rect' | 'circle' | 'polygon' | 'L' | 'T' | 'I' | 'H';
  width: number;
  depth: number;
  radius?: number;
  polygon?: Vec2[];
  height: number;
  baseOffset: number;
  structural?: boolean;
  flangeThickness: number;
  webThickness: number;
}

export interface BeamElement extends BaseElement {
  kind: 'beam';
  start: Vec2;
  end: Vec2;
  width: number;
  depth: number;
  elevation?: number;
  topZ: number;
  structural?: boolean;
  profile: string;
  flangeWidth: number;
  flangeThickness: number;
  webThickness: number;
}

export interface SlabElement extends BaseElement {
  kind: 'slab';
  boundary: Vec2[];
  holes: Vec2[][];
  thickness: number;
  elevation?: number;
  topZ: number;
  structural?: boolean;
  slope?: number;
  slabType?: string;
  spanDirection?: number;
}

export interface RoofElement extends BaseElement {
  kind: 'roof';
  boundary: Vec2[];
  holes?: Vec2[][];
  roofType: 'flat' | 'mono' | 'gable' | 'hip' | 'shed';
  pitchDeg: number;
  overhang: number;
  thickness: number;
  elevation: number;
  baseZ: number;
  ridgeDir?: number;
  ridgeAngle?: number;
}

export interface StairElement extends BaseElement {
  kind: 'stair';
  position: Vec2;
  origin: Vec2;
  rotation: number;
  direction: number;
  width: number;
  length: number;
  risers: number;
  riserHeight: number;
  treadDepth: number;
  height: number;
  baseOffset: number;
  baseZ: number;
  stairType: 'straight' | 'L' | 'U';
  shape: 'straight' | 'L' | 'U' | string;
  flightSplit: number;
  landingDepth: number;
  turn: 1 | -1 | number;
  waist: number;
  handrail: boolean;
  familyId: FamilyId;
}

export interface SpaceElement extends BaseElement {
  kind: 'space';
  boundary: Vec2[];
  holes: Vec2[][];
  number: string;
  label: string;
  area: number;
  category: string;
  height?: number;
  finishes?: { floor?: MaterialId; ceiling?: MaterialId; wall?: MaterialId; skirting?: MaterialId };
}

export interface FurnitureElement extends BaseElement {
  kind: 'furniture' | 'mep_fixture';
  position: Vec2;
  rotation: number;
  width: number;
  depth: number;
  height: number;
  baseOffset: number;
  z?: number;
  mirrored?: boolean;
  circuitId?: string;
  fixtureType?: string;
  systems?: string[];
  familyId: FamilyId;
}

export type MepSystem =
  | 'conduit' | 'cable_tray' | 'cold_water' | 'hot_water'
  | 'drainage' | 'storm' | 'vent'
  | 'duct_supply' | 'duct_return' | 'duct_exhaust'
  | 'fire_sprinkler' | 'gas';

export interface MepSegmentElement extends BaseElement {
  kind: 'mep_segment';
  system: MepSystem;
  path: Vec3[];
  diameter: number;
  width?: number;
  height?: number;
  shape: 'round' | 'rect';
  slope?: number;
  circuitId?: string;
  section: { shape: 'round' | 'rect' | string; width?: number; height?: number; diameter?: number };
}

export interface ProxyElement extends BaseElement {
  kind: 'proxy';
  assemblyId: string;
  params: Record<string, PropValue>;
  footprint: Vec2[];
  baseZ: number;
  height: number;
}

export type BIMElement =
  | WallElement
  | DoorElement
  | WindowElement
  | ColumnElement
  | BeamElement
  | SlabElement
  | RoofElement
  | StairElement
  | SpaceElement
  | FurnitureElement
  | MepSegmentElement
  | ProxyElement;

export interface Storey {
  id: Id;
  name: string;
  index: number;
  elevation: number;
  height: number;
}

export interface GridLine {
  id: Id;
  label: string;
  axis?: 'X' | 'Y' | string;
  start: Vec2;
  end: Vec2;
}

export interface SourceFile {
  id: Id;
  name: string;
  discipline: Discipline;
  visible: boolean;
  placement: { offset: Vec2; rotation: number; scale: number; elevation?: number };
}

export interface MaterialDef {
  id: MaterialId;
  name: string;
  category?: string;
  color: string;
  opacity?: number;
  roughness?: number;
  metalness?: number;
  hatchPattern?: string;
  hatch?: string;
  hatchScale?: number;
  hatchAngle?: number;
  textureUrl?: string;
  texture?: 'none' | 'brick' | 'blockwork' | 'wood' | 'concrete' | 'plaster' | 'tile' | 'steel' | 'roof_sheet' | 'stone' | string;
  textureScale?: number;
  density?: number;
}

export interface UnresolvedItem {
  id: Id;
  sourceFileId?: Id;
  handle?: string;
  layer: string;
  reason: string;
  bounds?: Box2;
  entities?: RawEntity[];
  suggestedKind?: ElementKind;
  confidence?: number;
}

export interface ProjectMeta {
  name: string;
  location: string;
  client: string;
  ncaProjectNumber: string;
  date: string;
  author: string;
  revision: string;
  description: string;
  custom: Record<string, PropValue>;
}

export type SiteProvenance = 'map-derived' | 'imported' | 'field-verified' | 'cadastral';

export interface SiteAttestation {
  by: string;
  date: string;
  ref: string;
  note?: string;
}

export interface SiteAuditEntry {
  id: Id;
  timestamp: string;
  action: 'upgrade_provenance';
  targetIds: Id[];
  fromProvenances: SiteProvenance[];
  toProvenance: 'field-verified' | 'cadastral';
  attestation: SiteAttestation;
}

export interface SiteHorizontalCalibration {
  params: { a: number; b: number; tE: number; tN: number; scale: number; rotationDeg: number };
  residuals: Array<{ id: string; dE: number; dN: number; dist: number }>;
  rms: number;
  controlIds: string[];
}

export interface SiteVerticalCalibration {
  params: { mode: 'shift' | 'plane'; originE: number; originN: number; shift: number; slopeE: number; slopeN: number };
  residuals: Array<{ id: string; residual: number }>;
  rms: number;
  controlIds: string[];
}

export interface SiteCalibration {
  horizontal?: SiteHorizontalCalibration;
  vertical?: SiteVerticalCalibration;
}

export interface SiteCrs {
  horizontalEpsg: number;
  verticalDatum: string;
  originLatLon?: [number, number];
  calibration?: SiteCalibration;
}

export interface SitePlotVertex {
  id: Id;
  e: number;
  n: number;
  provenance: SiteProvenance;
}

export interface SitePlot {
  id: Id;
  vertices: SitePlotVertex[];
  provenance: SiteProvenance;
  attestation?: SiteAttestation;
}

export type SiteStationKind = 'control' | 'benchmark' | 'grid' | 'spot' | 'observed';

export interface SiteStation {
  id: Id;
  name: string;
  e: number;
  n: number;
  rl?: number;
  kind: SiteStationKind;
  provenance: SiteProvenance;
}

export type SiteBoreholeKind = 'borehole' | 'trialPit' | 'sample';

export interface SiteBorehole {
  id: Id;
  kind: SiteBoreholeKind;
  e: number;
  n: number;
  rl?: number;
  depth?: number;
  gwtDepth?: number;
  logRef?: string;
  provenance: SiteProvenance;
}

export interface SiteBreakline {
  id: Id;
  stationIds: Id[];
}

export interface SiteSurface {
  id: Id;
  name: string;
  kind: 'EG' | 'FG';
  stationIds: Id[];
  breaklines?: SiteBreakline[];
  boundaryPlotId?: Id;
  provenance: SiteProvenance;
  contourIntervalM: number;
}

export interface SiteTerrain {
  egSurfaceId?: Id;
  fgSurfaceId?: Id;
  surfaces?: SiteSurface[];
}

export interface SiteFootprint {
  id: Id;
  polygon: Vec2[];
  origin?: { e: number; n: number };
  rotationDeg: number;
  modelOrigin?: Vec2;
  elementId?: Id;
}

export interface BoreholeLayerParams {
  gamma?: number;
  gammaSat?: number;
  cu?: number;
  cPrime?: number;
  phiPrime?: number;
  E?: number;
}

export interface BoreholeLayer {
  id: Id;
  fromM: number;
  toM: number;
  description: string;
  uscs?: string;
  aashto?: string;
  moisture?: number;
  consistencyOrDensity?: string;
  params?: BoreholeLayerParams;
}

export interface SptReading {
  depthM: number;
  N: number;
  n60?: number;
}

export interface BoreholeSample {
  id: Id;
  depthM: number;
  kind: string;
}

export interface BoreholeLabTest {
  id: Id;
  sampleId: Id;
  type: string;
  values: Record<string, number | string>;
  standard?: string;
}

export interface GroundwaterObs {
  date: string;
  depthM: number;
  note?: string;
}

export interface BoreholeLog {
  boreholeId: Id;
  method: string;
  date: string;
  loggedBy: string;
  termDepth: number;
  layers: BoreholeLayer[];
  spt: SptReading[];
  samples: BoreholeSample[];
  labTests: BoreholeLabTest[];
  gwObs: GroundwaterObs[];
  provenance: SiteProvenance;
}

export interface SoilParamSet {
  id: Id;
  name: string;
  source: {
    boreholeIds: Id[];
    layerIds: Id[];
    manual: boolean;
  };
  gamma: number;
  gammaSat: number;
  cPrime: number;
  phiPrime: number;
  cu: number;
  allowableBearingKpa?: number;
  settlementMm?: number;
  gwtDepthM: number;
  bearingInputs?: Record<string, PropValue>;
  assumptions: string[];
  verifyByEngineer: true;
  version: string;
}

export interface SiteGeotech {
  logs: BoreholeLog[];
  paramSets: SoilParamSet[];
}

export interface SiteModel {
  crs: SiteCrs;
  plot?: SitePlot;
  stations: SiteStation[];
  boreholes: SiteBorehole[];
  terrain?: SiteTerrain;
  footprints?: SiteFootprint[];
  geotech?: SiteGeotech;
  audit?: SiteAuditEntry[];
}

export interface BIMModel {
  schema: 'fundi.bim.v1';
  id: Id;
  meta: ProjectMeta;
  storeys: Storey[];
  elements: BIMElement[];
  grids: GridLine[];
  sourceFiles: SourceFile[];
  materials: Record<MaterialId, MaterialDef>;
  unresolved: UnresolvedItem[];
  site?: SiteModel;
}

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  elementId?: Id;
  storeyId?: Id;
}

export interface ChangeSet {
  added: Id[];
  updated: Id[];
  modified?: Id[];
  removed: Id[];
  storeysChanged?: boolean;
  metaChanged?: boolean;
  gridsChanged?: boolean;
  siteChanged?: boolean;
}

export interface Command {
  label: string;
  apply(model: BIMModel): { model: BIMModel; changes: ChangeSet };
  invert?(model: BIMModel): Command;
  revert?(model: BIMModel): { model: BIMModel; changes: ChangeSet };
}

export interface BIMStoreAPI {
  getModel(): BIMModel;
  setModel(model: BIMModel, source?: string): void;
  getVersion(): number;
  getElement(id: Id): BIMElement | undefined;
  getSelection(): Id[];
  setSelection(ids: Id[]): void;
  execute(cmd: Command): void;
  transaction(label: string, fn: (tx: { execute(cmd: Command): void }) => void): void;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  historyLabels?(): { undo: string[]; redo: string[] };
  subscribe(listener: (changes: ChangeSet, source?: string) => void): () => void;
}

// Geometry / Mesh
export interface MeshGeo {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  uvs?: Float32Array;
}

export interface MeshData {
  elementId: Id;
  part?: string;
  material?: MaterialId;
  materialId: MaterialId;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  uvs?: Float32Array;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

// 2D Drawing / Views
export interface DrawStyle {
  layer: string;
  color?: string;
  lineweight?: number;
  linetype?: string;
  opacity?: number;
}

export type DrawEntity =
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'line'; a: Vec2; b: Vec2 }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'polyline'; points: Vec2[]; closed: boolean; bulges?: number[] }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'circle'; center: Vec2; radius: number }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'arc'; center: Vec2; radius: number; start: number; end: number }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'ellipse'; center: Vec2; major: Vec2; ratio: number; start: number; end: number }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'spline'; controlPoints: Vec2[]; degree: number; knots?: number[]; weights?: number[]; closed: boolean }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'hatch'; polygons: Polygon[]; outer?: Vec2[]; holes?: Vec2[][]; pattern: string; scale: number; angle: number; color?: string; solidColor?: string }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'text'; position: Vec2; height: number; rotation: number; content: string; anchor?: 'left' | 'center' | 'right'; width?: number }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'dimension'; kind: string; dimKind?: string; styleName?: string; defPoints: Vec2[]; textPosition?: Vec2; textOverride?: string; value: number; text: string; graphics: DrawEntity[] }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'insert'; blockName?: string; position: Vec2; rotation: number; scale: Vec2; attribs?: Record<string, string> }
  | { id: Id; sourceId?: Id; style: DrawStyle; type: 'leader'; points: Vec2[]; text?: string; arrow?: 'closed' | 'open' | 'dot' | 'none' | string };

export interface DrawLayer {
  name: string;
  color?: string;
  lineweight?: number;
  linetype?: string;
  visible: boolean;
  locked?: boolean;
}

export interface DrawingDoc {
  id: Id;
  name?: string;
  title?: string;
  kind?: string;
  storeyId?: Id;
  scale: number;
  bounds: Box2;
  layers: DrawLayer[];
  blocks?: Record<string, DrawEntity[]>;
  entities: DrawEntity[];
}

export interface Symbol2DParams {
  position: Vec2;
  rotation: number;
  width?: number;
  depth?: number;
  swingSide?: 1 | -1;
  hinge?: 'left' | 'right';
  layer?: string;
  label?: string;
  mirrored?: boolean;
  panes?: number;
  wallThickness?: number;
  risers?: number;
  treadDepth?: number;
  flightSplit?: number;
  landingDepth?: number;
  turn?: 1 | -1 | number;
}

export interface DimStyle {
  name: string;
  layer?: string;
  color?: string;
  lineweight?: number;
  textHeight?: number;
  textHeightMm?: number;
  textGapMm?: number;
  arrowSize?: number;
  arrowSizeMm?: number;
  arrow?: string;
  extOffset?: number;
  extOffsetMm?: number;
  extExtend?: number;
  extExtendMm?: number;
  baselineSpacingMm?: number;
  precision: number;
  unitScale: number;
  unitsDisplay?: string;
  suffix?: string;
}

export interface SectionDef {
  id: Id;
  name: string;
  start?: Vec2;
  end?: Vec2;
  a: Vec2;
  b: Vec2;
  depth: number;
  direction?: 1 | -1;
  lookSide: 1 | -1;
  bottom: number;
  top: number;
  scale: number;
}

export interface ElevationDef {
  id: Id;
  name: string;
  direction: 'N' | 'S' | 'E' | 'W' | number | Vec2;
  kind?: string;
  origin?: Vec2;
  bounds?: Box2;
  scale?: number;
  storeyId?: Id;
  offset?: number;
}

export interface DetailDef {
  id: Id;
  name: string;
  number?: string;
  shape?: 'circle' | 'rect' | string;
  center: Vec2;
  radius?: number;
  size?: Vec2;
  width?: number;
  height?: number;
  scale: number;
  storeyId?: Id;
  sourceViewId?: Id;
  sheetRef?: string;
}

export interface SavedView3D {
  id: Id;
  name: string;
  position: Vec3;
  target: Vec3;
  projection: 'perspective' | 'orthographic';
  fov?: number;
  zoom?: number;
  hiddenStoreys?: Id[];
  hiddenDisciplines?: Discipline[];
  ghost?: boolean;
}

export interface TabState {
  id: Id;
  kind: 'plan' | 'section' | 'elevation' | 'detail' | '3d' | 'layout';
  label: string;
  title?: string;
  refId?: Id;
}

export interface ViewsState {
  activeTabId: Id;
  tabs: TabState[];
  sections: SectionDef[];
  elevations: ElevationDef[];
  details: DetailDef[];
  saved3D: SavedView3D[];
}

// DXF / DWG / Recognition
export interface DxfLayer {
  name: string;
  color?: number | null;
  linetype?: string;
  on?: boolean;
  off?: boolean;
  frozen?: boolean;
  locked?: boolean;
}

export interface RawEntityBase {
  handle: string;
  layer: string;
  color: number | null;
  linetype: string;
  space: 'model' | 'paper';
  layout?: string;
}

export type RawEntity =
  | (RawEntityBase & { type: 'LINE'; a: Vec3; b: Vec3 })
  | (RawEntityBase & { type: 'POLYLINE' | 'LWPOLYLINE'; points: Vec2[]; bulges: number[]; closed: boolean; elevation: number; width: number })
  | (RawEntityBase & { type: 'POLYLINE3D'; points: Vec3[]; closed: boolean })
  | (RawEntityBase & { type: 'SOLID' | 'FACE3D'; points: Vec3[] })
  | (RawEntityBase & { type: 'POINT'; position: Vec3 })
  | (RawEntityBase & { type: 'CIRCLE'; center: Vec2; radius: number; z: number })
  | (RawEntityBase & { type: 'ARC'; center: Vec2; radius: number; start: number; end: number; z: number })
  | (RawEntityBase & { type: 'ELLIPSE'; center: Vec2; major: Vec2; ratio: number; start: number; end: number; z: number })
  | (RawEntityBase & { type: 'SPLINE'; controlPoints: Vec3[]; fitPoints: Vec3[]; degree: number; knots: number[]; weights: number[]; closed: boolean })
  | (RawEntityBase & { type: 'HATCH'; loops: Array<{ points: Vec2[]; bulges: number[]; external: boolean }>; pattern: string; angle: number; scale: number; solid: boolean })
  | (RawEntityBase & { type: 'TEXT' | 'MTEXT'; position: Vec2; content: string; text?: string; height: number; width: number; rotation: number })
  | (RawEntityBase & { type: 'DIMENSION'; defPoints: Vec2[]; content?: string; text?: string; dimType?: number; measurement?: number; blockName?: string; dimKind?: string })
  | (RawEntityBase & { type: 'INSERT'; blockName: string; position: Vec3; rotation: number; scale: Vec3; attribs?: Record<string, string>; attributes?: Record<string, string>; columns?: number; rows?: number; colSpacing?: number; rowSpacing?: number })
  | (RawEntityBase & { type: 'LEADER'; points: Vec2[]; content?: string; text?: string });

export interface DxfBlockDef {
  name?: string;
  base?: Vec2;
  entities: RawEntity[];
}

export interface DxfDocument {
  version: string;
  units: 'mm' | 'cm' | 'm' | 'in' | 'ft' | 'unitless' | 'other';
  insunits: number;
  unitScaleToMetres: number;
  unitsGuessed: boolean;
  bounds?: Box2;
  extents: Box2 | null;
  layouts: string[];
  layers: Record<string, DxfLayer>;
  blocks: Record<string, RawEntity[] | DxfBlockDef>;
  entities: RawEntity[];
}

export interface DxfParseResult {
  doc: DxfDocument;
  warnings: string[];
}

export type DwgToDxf = (bytes: Uint8Array) => Promise<string | DxfDocument>;

export interface RecogOptions {
  wallHeight: number;
  minWallThickness: number;
  maxWallThickness: number;
  doorHeight: number;
  windowSill: number;
  windowHeight: number;
  snapTol: number;
}

export interface RecogInput {
  doc?: DxfDocument;
  entities: RawEntity[];
  layers: DxfLayer[];
  storeyId: Id;
  sourceFileId: Id;
  unitScale: number;
  layerDiscipline?: Record<string, Discipline>;
  options?: Partial<RecogOptions>;
}

export interface RecogResult {
  elements: BIMElement[];
  grids: GridLine[];
  unresolved: UnresolvedItem[];
  warnings: string[];
  stats?: Record<string, number>;
}

// Tools / Snapping
export type SnapKind =
  | 'endpoint' | 'midpoint' | 'center' | 'intersection' | 'perpendicular'
  | 'nearest' | 'grid' | 'ortho' | 'quadrant' | 'tangent' | 'extension' | 'parallel' | 'polar' | 'node';

export interface SnapResult {
  point: Vec2;
  kind: SnapKind;
  entityId?: Id;
  distance: number;
  label?: string;
  guides?: Array<{ a: Vec2; b: Vec2 }>;
}

export type SnapFn = (pt: Vec2, base?: Vec2) => SnapResult | null;

export interface ToolContext {
  store: BIMStoreAPI;
  storeyId: Id;
  snap: SnapFn;
  layer: string;
  style?: DrawStyle;
  scale: number;
  onPreview?(entities: DrawEntity[]): void;
  onCommit?(entities: DrawEntity[]): void;
  commit(entities: DrawEntity[], label?: string): void;
}

export interface Tool {
  readonly name: string;
  pointerDown(ctx: ToolContext, pt: Vec2, button?: 0 | 1 | 2): void;
  pointerMove(ctx: ToolContext, pt: Vec2): void;
  key(ctx: ToolContext, key: string): void;
  text(ctx: ToolContext, input: string): void;
  finish(ctx: ToolContext): void;
  cancel(): void;
  preview(): DrawEntity[];
  prompt(): string;
  fields(): Array<{ name: string; value: string }>;
}
