import type { PlanToolId } from '../components/bim_studio/Plan2DEditor';

export type RibbonTab =
  | 'Home'
  | 'Draw'
  | 'Modify'
  | 'Annotate'
  | 'Structure'
  | 'QS'
  | 'Site'
  | 'View'
  | 'Manage';

export type WorkspaceTab =
  | 'plan'
  | '2d'
  | '3d'
  | 'section'
  | 'elevation'
  | 'sheet'
  | 'schedule'
  | 'boq'
  | 'map';

export type BottomDockTab = 'tables' | 'analysis' | 'module' | 'charts';

export type ModuleId =
  | 'core'
  | 'drawing'
  | 'visualise'
  | 'structure'
  | 'steel'
  | 'concrete_beam'
  | 'concrete_column'
  | 'concrete_slab'
  | 'concrete_foundation'
  | 'concrete_retaining'
  | 'concrete_wall'
  | 'concrete_stair'
  | 'timber'
  | 'masonry'
  | 'soil'
  | 'site'
  | 'pool'
  | 'mep'
  | 'qs'
  | 'roads';

export interface DockPreset {
  ribbonTab: RibbonTab;
  workspaceTab: WorkspaceTab;
  leftOpen: boolean;
  rightOpen: boolean;
  bottomOpen: boolean;
  bottomTab: BottomDockTab;
}

export interface ModuleCommand {
  id: string;
  label: string;
  tool?: PlanToolId;
  action?: string;
}

export interface ModuleRibbonGroup {
  group: string;
  commands: ModuleCommand[];
}

export interface ModuleDefinition {
  id: ModuleId;
  title: string;
  standard?: string;
  /** Exact routes or prefix patterns (ending with *) that activate this preset */
  presetRoutes: string[];
  dockPreset: DockPreset;
  dataNamespace: string;
  ribbonGroups?: ModuleRibbonGroup[];
  leftSectionTitle?: string;
  rightInspectorTitle?: string;
  bottomDockTitle?: string;
  viewportLayers?: string[];
  tools?: PlanToolId[];
  /** True for calculator-style modules that can operate on a scratch BIMModel */
  supportsScratchModel?: boolean;
}

const REGISTRY = new Map<ModuleId, ModuleDefinition>();

export function registerModule(def: ModuleDefinition): void {
  REGISTRY.set(def.id, def);
}

export function getModule(id: ModuleId): ModuleDefinition {
  return REGISTRY.get(id) ?? REGISTRY.get('core')!;
}

export function listModules(): ModuleDefinition[] {
  return Array.from(REGISTRY.values());
}

export function resolveModuleForRoute(pathname: string): ModuleDefinition {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  // Exact match first
  for (const mod of REGISTRY.values()) {
    if (mod.presetRoutes.includes(clean)) return mod;
  }
  // Prefix match (patterns ending with /*)
  let best: ModuleDefinition | null = null;
  let bestLen = -1;
  for (const mod of REGISTRY.values()) {
    for (const pat of mod.presetRoutes) {
      if (!pat.endsWith('/*')) continue;
      const prefix = pat.slice(0, -2);
      if ((clean === prefix || clean.startsWith(prefix + '/')) && prefix.length > bestLen) {
        best = mod;
        bestLen = prefix.length;
      }
    }
  }
  return best ?? REGISTRY.get('core')!;
}

// ---------------------------------------------------------------------------
// Built-in Module Registrations
// ---------------------------------------------------------------------------

registerModule({
  id: 'core',
  title: 'CAD / BIM / IFC Workbench',
  standard: 'IFC4 · BS 8110 · EN 1992',
  presetRoutes: ['/interop/cad-bim'],
  dockPreset: {
    ribbonTab: 'Home',
    workspaceTab: 'plan',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: false,
    bottomTab: 'tables',
  },
  dataNamespace: 'core',
  leftSectionTitle: 'Project Tree & Layers',
  rightInspectorTitle: 'Element Properties',
  bottomDockTitle: 'Model Database',
  tools: ['select', 'wall', 'door', 'window', 'slab', 'column', 'beam', 'stair', 'roof'],
});

registerModule({
  id: 'drawing',
  title: '2D CAD Drafting',
  standard: 'ISO 128 · BS 8888',
  presetRoutes: ['/drawing', '/drawing/columns_beams', '/drawing/roof_structure', '/drawing/slabs', '/drawing/dimensions', '/drawing/materials'],
  dockPreset: {
    ribbonTab: 'Draw',
    workspaceTab: 'plan',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: false,
    bottomTab: 'tables',
  },
  dataNamespace: 'cad2d',
  leftSectionTitle: 'Layers & Blocks',
  rightInspectorTitle: 'Entity Properties',
  tools: ['select', 'line', 'polyline', 'rect', 'polygon', 'circle', 'arc', 'ellipse', 'spline', 'hatch', 'text', 'dim_linear'],
});

registerModule({
  id: 'visualise',
  title: '3D BIM Visualiser',
  standard: 'PBR · IFC4',
  presetRoutes: ['/visualise'],
  dockPreset: {
    ribbonTab: 'View',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: false,
    bottomTab: 'tables',
  },
  dataNamespace: 'visualise',
  leftSectionTitle: 'Model Tree',
  rightInspectorTitle: 'Materials & Views',
});

registerModule({
  id: 'structure',
  title: 'Structure — ETABS-Style Analysis & Design',
  standard: 'BS 8110 · BS 6399 · EN 1990–1998',
  presetRoutes: ['/structural/workspace', '/structural/manual/eurocode_structural_app'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'analysis',
  },
  dataNamespace: 'structure',
  leftSectionTitle: 'Structural Tree & Stories',
  rightInspectorTitle: 'Analytical & Design Properties',
  bottomDockTitle: 'Analysis Results & ETABS Tables',
  viewportLayers: ['analytical-nodes', 'analytical-members', 'analytical-loads', 'analytical-deformed', 'analytical-diagrams'],
  tools: ['select', 'grid', 'column', 'beam', 'slab', 'wall'],
  supportsScratchModel: true,
});

registerModule({
  id: 'steel',
  title: 'Steel Member & Connection Design',
  standard: 'BS 5950-1:2000 · EN 1993',
  presetRoutes: ['/structural/manual/steel', '/structural/automatic/bolt_connections', '/structural/automatic/weld_connections'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'steel',
  rightInspectorTitle: 'Steel Section & Utilisation',
  bottomDockTitle: 'Steel Design & Connections',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_beam',
  title: 'RC Beam Design',
  standard: 'BS 8110 · Eurocode 2',
  presetRoutes: ['/structural/manual/beam'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_beam',
  bottomDockTitle: 'RC Beam Design & BMD/SFD',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_column',
  title: 'RC Column Design',
  standard: 'BS 8110 · Eurocode 2',
  presetRoutes: ['/structural/manual/column'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_column',
  bottomDockTitle: 'RC Column Design',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_slab',
  title: 'RC Slab Design',
  standard: 'BS 8110 · Eurocode 2',
  presetRoutes: ['/structural/manual/slabs'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: 'plan',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_slab',
  bottomDockTitle: 'RC Slab Design',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_foundation',
  title: 'RC Foundation Design',
  standard: 'BS 8110 · BS 8004 · EN 1997',
  presetRoutes: ['/structural/manual/foundation'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_foundation',
  bottomDockTitle: 'Foundation Design (Pad / Strip / Pile)',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_retaining',
  title: 'Retaining Wall Design',
  standard: 'BS 8002 · EN 1997',
  presetRoutes: ['/structural/manual/retaining'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_retaining',
  bottomDockTitle: 'Retaining Wall Stability & Reinforcement',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_wall',
  title: 'RC Wall Design',
  standard: 'BS 8110 · Eurocode 2',
  presetRoutes: ['/structural/manual/wall'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_wall',
  bottomDockTitle: 'RC Wall Design',
  supportsScratchModel: true,
});

registerModule({
  id: 'concrete_stair',
  title: 'RC Stair Design',
  standard: 'BS 8110 · Eurocode 2',
  presetRoutes: ['/structural/manual/stairs'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'concrete_stair',
  bottomDockTitle: 'RC Staircase Design',
  supportsScratchModel: true,
});

registerModule({
  id: 'timber',
  title: 'Timber Design',
  standard: 'BS 5268-2:2002 · EN 1995',
  presetRoutes: ['/structural/manual/Timber_design'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'timber',
  bottomDockTitle: 'Timber Member Checks',
  supportsScratchModel: true,
});

registerModule({
  id: 'masonry',
  title: 'Masonry Design',
  standard: 'BS 5628-1:2005 · EN 1996',
  presetRoutes: ['/structural/manual/Masonry_design'],
  dockPreset: {
    ribbonTab: 'Structure',
    workspaceTab: 'plan',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'masonry',
  bottomDockTitle: 'Masonry Wall Checks',
  supportsScratchModel: true,
});

registerModule({
  id: 'soil',
  title: 'Soil Mechanics & Boreholes',
  standard: 'BS 5930 · EN 1997-2',
  presetRoutes: ['/surveying/soil-mechanics'],
  dockPreset: {
    ribbonTab: 'Site',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'soil',
  viewportLayers: ['site-boreholes', 'site-terrain-eg'],
  bottomDockTitle: 'Borehole Logs, Lab Tests & Bearing Capacity',
  supportsScratchModel: true,
});

registerModule({
  id: 'site',
  title: 'Site, Surveying & Terrain',
  standard: 'UTM / Arc 1960 / WGS84',
  presetRoutes: [
    '/surveying',
    '/surveying/site',
    '/surveying/contouring',
    '/surveying/earthworks',
    '/surveying/geoid-model',
    '/surveying/utilities',
    '/surveying/setting-out',
    '/surveying/monitoring',
  ],
  dockPreset: {
    ribbonTab: 'Site',
    workspaceTab: 'map',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'site',
  viewportLayers: ['site-boundary', 'site-terrain-eg', 'site-terrain-fg', 'site-contours', 'site-setbacks', 'site-boreholes'],
  bottomDockTitle: 'Survey Grid, Calibration & Earthworks',
});

registerModule({
  id: 'roads',
  title: 'Road & Railway Alignment',
  standard: 'AASHTO · DMRB',
  presetRoutes: ['/surveying/road-railway', '/drawing/roads'],
  dockPreset: {
    ribbonTab: 'Site',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'roads',
  bottomDockTitle: 'Horizontal & Vertical Alignment',
  supportsScratchModel: true,
});

registerModule({
  id: 'pool',
  title: 'Swimming Pool Parametric BIM & Design',
  standard: 'BS 8007 · EN 1992-3',
  presetRoutes: ['/quantity/manual/swimming-pool-taking-off'],
  dockPreset: {
    ribbonTab: 'QS',
    workspaceTab: '3d',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'pool',
  bottomDockTitle: 'Parametric Pool Builder, Structural & BOQ',
  supportsScratchModel: true,
});

registerModule({
  id: 'mep',
  title: 'MEP — Electrical & Plumbing',
  standard: 'BS 7671 · BS EN 806',
  presetRoutes: ['/drawing/electrical', '/drawing/plumbing', '/quantity/manual/electrical_plumbing'],
  dockPreset: {
    ribbonTab: 'Home',
    workspaceTab: 'plan',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: true,
    bottomTab: 'module',
  },
  dataNamespace: 'mep',
  bottomDockTitle: 'MEP Circuits, Pipe Runs & Clash Check',
  supportsScratchModel: true,
});

registerModule({
  id: 'qs',
  title: 'Quantity Surveying & BOQ',
  standard: 'SMM7 · NRM2 · CSMM',
  presetRoutes: ['/quantity/manual/*'],
  dockPreset: {
    ribbonTab: 'QS',
    workspaceTab: 'boq',
    leftOpen: true,
    rightOpen: true,
    bottomOpen: false,
    bottomTab: 'tables',
  },
  dataNamespace: 'qs',
  bottomDockTitle: 'BOQ & Takeoff Schedules',
});
