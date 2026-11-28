/**
 * Fundi Studio — Engineering Resource Library Catalogue
 *
 * Organises real, locally available and backend-backed resources across two
 * independent axes: `discipline` and `resourceType`.
 * Every `route` points to an actual registered route in `src/components/engineering_appp.jsx`.
 */

export const DISCIPLINES = [
  { id: 'all', label: 'All Disciplines' },
  { id: 'structural', label: 'Structural Engineering' },
  { id: 'steel', label: 'Steel Engineering' },
  { id: 'cad', label: 'CAD & Detailing' },
  { id: 'civil', label: 'Civil & Site Works' },
  { id: 'qs', label: 'Quantity Surveying & BOQ' },
  { id: 'surveying', label: 'Surveying & Geospatial' },
  { id: 'mep', label: 'Electrical & MEP' },
  { id: 'geotech', label: 'Materials & Geotechnical' },
];

export const RESOURCE_TYPES = [
  { id: 'all', label: 'All Types' },
  { id: 'parametric', label: 'Parametric Models' },
  { id: 'drawing', label: 'Drawing Templates' },
  { id: 'preset', label: 'Calculation Presets' },
  { id: 'measurement', label: 'Measurement Packages' },
  { id: 'bim', label: 'BIM / IFC Resources' },
];

export const STARTER_RESOURCES = [
  // ---- Structural Engineering ----
  {
    id: 'struct-building-3s',
    generatorKey: null,
    name: '3-Storey RC Moment Frame Building',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Editable 3-storey reinforced concrete frame with grids, columns, beams, and floor slabs.',
    previewKind: 'frame',
    route: '/structural/workspace',
    destinationLabel: 'Structure Builder',
    offlineCapable: true,
    parameters: [
      { name: 'storeys', label: 'Storeys', type: 'int', default: 3, min: 1, max: 12, unit: 'floors' },
      { name: 'bay_x_m', label: 'Bay Width X', type: 'float', default: 5.0, min: 2.0, max: 12.0, unit: 'm' },
      { name: 'bay_y_m', label: 'Bay Width Y', type: 'float', default: 5.0, min: 2.0, max: 12.0, unit: 'm' },
    ],
    included: ['Structural grid (X/Y)', '3.5 m storey levels', 'RC columns, beams & slabs'],
  },
  {
    id: 'beam',
    generatorKey: 'beam',
    name: 'RC Rectangular Beam',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Reinforced concrete beam with longitudinal bars, shear links, and EC2 design workspace.',
    previewKind: 'beam',
    route: '/structural/manual/beam',
    destinationLabel: 'RC Beam Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'span_m', label: 'Span', type: 'float', default: 6.0, min: 1.0, max: 20.0, unit: 'm', required: true },
      { name: 'width_mm', label: 'Width', type: 'int', default: 300, min: 150, max: 1200, unit: 'mm', required: true },
      { name: 'depth_mm', label: 'Depth', type: 'int', default: 500, min: 200, max: 1800, unit: 'mm', required: true },
    ],
    included: ['Bending & shear checks', 'Deflection verification', 'Parametric 3D/DXF export (when online)'],
  },
  {
    id: 'column',
    generatorKey: 'column',
    name: 'RC Square Column',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Braced reinforced concrete column with axial-moment interaction and starter bars.',
    previewKind: 'column',
    route: '/structural/manual/column',
    destinationLabel: 'RC Column Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'height_m', label: 'Height', type: 'float', default: 3.5, min: 1.5, max: 12.0, unit: 'm', required: true },
      { name: 'width_mm', label: 'Width', type: 'int', default: 350, min: 200, max: 1200, unit: 'mm', required: true },
      { name: 'depth_mm', label: 'Depth', type: 'int', default: 350, min: 200, max: 1200, unit: 'mm', required: true },
    ],
    included: ['N-M interaction check', 'Link spacing', 'Parametric 3D/DXF export (when online)'],
  },
  {
    id: 'slab',
    generatorKey: 'slab',
    name: 'RC Two-Way Slab Panel',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Parametric reinforced concrete floor slab with two-way bending and reinforcement mesh.',
    previewKind: 'slab',
    route: '/structural/manual/slabs',
    destinationLabel: 'RC Slab Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'lx_m', label: 'Short Span Lx', type: 'float', default: 5.0, min: 1.5, max: 15.0, unit: 'm', required: true },
      { name: 'ly_m', label: 'Long Span Ly', type: 'float', default: 4.5, min: 1.5, max: 15.0, unit: 'm', required: true },
      { name: 'thickness_mm', label: 'Thickness', type: 'int', default: 175, min: 100, max: 500, unit: 'mm', required: true },
    ],
    included: ['BS 8110 / EC2 coefficients', 'Shear & deflection check', 'Slab panel schedule'],
  },
  {
    id: 'pad_footing',
    generatorKey: 'pad_footing',
    name: 'Isolated Pad Footing',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Square or rectangular RC pad foundation with column pedestal and bearing check.',
    previewKind: 'footing',
    route: '/structural/manual/foundation',
    destinationLabel: 'Foundation Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'length_m', label: 'Length', type: 'float', default: 2.0, min: 0.8, max: 8.0, unit: 'm', required: true },
      { name: 'width_m', label: 'Width', type: 'float', default: 2.0, min: 0.8, max: 8.0, unit: 'm', required: true },
      { name: 'depth_mm', label: 'Depth', type: 'int', default: 450, min: 250, max: 1500, unit: 'mm', required: true },
    ],
    included: ['Bearing pressure check', 'Punching shear', 'Base reinforcement'],
  },
  {
    id: 'retaining_wall',
    generatorKey: 'retaining_wall',
    name: 'Cantilever Retaining Wall',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Earth-retaining cantilever RC wall with stability (overturning, sliding, bearing) checks.',
    previewKind: 'retaining',
    route: '/structural/manual/retaining',
    destinationLabel: 'Retaining Wall Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'height_m', label: 'Stem Height', type: 'float', default: 3.5, min: 1.0, max: 10.0, unit: 'm', required: true },
      { name: 'base_width_m', label: 'Base Width', type: 'float', default: 2.4, min: 0.8, max: 8.0, unit: 'm', required: true },
    ],
    included: ['Active earth pressure', 'Sliding & overturning', 'Stem & heel steel'],
  },
  {
    id: 'stair',
    generatorKey: 'stair',
    name: 'RC Flight & Landing Staircase',
    discipline: 'structural',
    resourceType: 'parametric',
    description: 'Reinforced concrete stair flight with waist thickness, riser/going geometry, and landing.',
    previewKind: 'stair',
    route: '/structural/manual/stairs',
    destinationLabel: 'Staircase Designer',
    offlineCapable: true,
    supportsInlineGenerate: true,
    parameters: [
      { name: 'span_m', label: 'Effective Span', type: 'float', default: 4.2, min: 1.5, max: 8.0, unit: 'm', required: true },
      { name: 'waist_mm', label: 'Waist Thickness', type: 'int', default: 175, min: 120, max: 350, unit: 'mm', required: true },
    ],
    included: ['Going/riser check', 'Main & distribution bars'],
  },
  {
    id: 'preset-ec2-suite',
    generatorKey: null,
    name: 'Eurocode 2 Continuous Member Preset',
    discipline: 'structural',
    resourceType: 'preset',
    description: 'Pre-configured Eurocode 2 structural calculation preset with partial safety factors.',
    previewKind: 'beam',
    route: '/structural/manual/eurocode_structural_app',
    destinationLabel: 'Eurocode 2 Suite',
    offlineCapable: true,
    parameters: [
      { name: 'concrete_grade', label: 'Concrete Grade', type: 'select', default: 'C30/37', options: ['C25/30', 'C30/37', 'C35/45', 'C40/50'] },
      { name: 'steel_grade', label: 'Rebar Grade', type: 'select', default: 'B500B', options: ['B500A', 'B500B', 'B500C'] },
    ],
    included: ['EC2 partial factors (γc=1.5, γs=1.15)', 'Exposure class XC1–XC4'],
  },

  // ---- Steel Engineering ----
  {
    id: 'steel-frame-portal',
    generatorKey: null,
    name: 'Steel Member & Portal Frame',
    discipline: 'steel',
    resourceType: 'parametric',
    description: 'UB/UC rolled steel beam, column, and truss member design to Eurocode 3 / BS 5950.',
    previewKind: 'steel',
    route: '/structural/manual/steel',
    destinationLabel: 'Steel Design Studio',
    offlineCapable: true,
    parameters: [
      { name: 'span_m', label: 'Span', type: 'float', default: 12.0, min: 3.0, max: 40.0, unit: 'm' },
      { name: 'grade', label: 'Steel Grade', type: 'select', default: 'S355', options: ['S275', 'S355', 'S460'] },
    ],
    included: ['Section classification', 'LTB & shear buckling', 'Deflection check'],
  },
  {
    id: 'steel-bolted-conn',
    generatorKey: null,
    name: 'Bolted End-Plate & Fin-Plate Preset',
    discipline: 'steel',
    resourceType: 'preset',
    description: 'Eurocode 3 bolted shear and moment connection verification preset.',
    previewKind: 'steel',
    route: '/structural/automatic/bolt_connections',
    destinationLabel: 'Bolted Connections',
    offlineCapable: true,
    parameters: [
      { name: 'bolt_class', label: 'Bolt Class', type: 'select', default: '8.8', options: ['4.6', '8.8', '10.9'] },
      { name: 'bolt_dia_mm', label: 'Bolt Diameter', type: 'int', default: 20, min: 12, max: 36, unit: 'mm' },
    ],
    included: ['Bolt shear & bearing', 'Plate block tearing'],
  },
  {
    id: 'steel-welded-conn',
    generatorKey: null,
    name: 'Fillet & Butt Weld Connection Preset',
    discipline: 'steel',
    resourceType: 'preset',
    description: 'Eurocode 3 directional weld throat stress and capacity check preset.',
    previewKind: 'steel',
    route: '/structural/automatic/weld_connections',
    destinationLabel: 'Welded Connections',
    offlineCapable: true,
    parameters: [
      { name: 'throat_mm', label: 'Throat Thickness', type: 'float', default: 6.0, min: 3.0, max: 20.0, unit: 'mm' },
    ],
    included: ['Weld throat stress', 'Base metal check'],
  },
  {
    id: 'roof-truss-framing',
    generatorKey: null,
    name: 'Roof Truss & Framing Generator',
    discipline: 'steel',
    resourceType: 'parametric',
    description: 'Gable, hip, and pitched roof truss framing layout with purlins and rafters.',
    previewKind: 'truss',
    route: '/drawing/roof_structure',
    destinationLabel: 'Roof Structure Workspace',
    offlineCapable: true,
    parameters: [
      { name: 'span_m', label: 'Truss Span', type: 'float', default: 9.0, min: 3.0, max: 24.0, unit: 'm' },
      { name: 'pitch_deg', label: 'Roof Pitch', type: 'float', default: 22.5, min: 5.0, max: 45.0, unit: '°' },
    ],
    included: ['Truss geometry', 'Rafter & purlin spacing'],
  },

  // ---- CAD & Detailing ----
  {
    id: 'cad-mlightcad-editor',
    generatorKey: null,
    name: 'MLightCAD 2D DXF/DWG Editor',
    discipline: 'cad',
    resourceType: 'drawing',
    description: 'Full write-mode 2D CAD workspace with LibreDWG DWG/DXF import, snaps, layers, and export.',
    previewKind: 'cad',
    route: '/drawing',
    destinationLabel: 'MLightCAD Workspace',
    offlineCapable: true,
    parameters: [
      { name: 'units', label: 'Drawing Units', type: 'select', default: 'Millimeters', options: ['Millimeters', 'Meters'] },
    ],
    included: ['DXF & DWG (LibreDWG WASM)', 'Write-mode CAD commands', 'DXF export'],
  },
  {
    id: 'cad-2d-drafting-sheet',
    generatorKey: null,
    name: '2D Structural Drafting & Title Block',
    discipline: 'cad',
    resourceType: 'drawing',
    description: 'Interactive Konva 2D drafting canvas with title block, layers, dimensions, and snap modes.',
    previewKind: 'cad',
    route: '/drawing',
    destinationLabel: '2D Drafting Canvas',
    offlineCapable: true,
    parameters: [
      { name: 'sheet_size', label: 'Sheet Size', type: 'select', default: 'A1', options: ['A0', 'A1', 'A2', 'A3'] },
    ],
    included: ['ISO title block', 'Endpoint/Midpoint snaps', 'Layer manager'],
  },
  {
    id: 'cad-rc-col-beam-detail',
    generatorKey: null,
    name: 'RC Column & Beam Detailing Sheet',
    discipline: 'cad',
    resourceType: 'drawing',
    description: 'Reinforcement detailing and bar bending schedule layout for beams and columns.',
    previewKind: 'beam',
    route: '/drawing/columns_beams',
    destinationLabel: 'Columns & Beams Detailing',
    offlineCapable: true,
    parameters: [],
    included: ['Longitudinal & link callouts', 'Section cuts'],
  },

  // ---- Civil & Site Works ----
  {
    id: 'civil-road-corridor',
    generatorKey: null,
    name: 'Road Cross-Section & Alignment',
    discipline: 'civil',
    resourceType: 'parametric',
    description: 'Parametric carriageway, shoulders, drainage side-drains, and pavement layers.',
    previewKind: 'road',
    route: '/drawing/roads',
    destinationLabel: 'Road Design Workspace',
    offlineCapable: true,
    parameters: [
      { name: 'lane_width_m', label: 'Lane Width', type: 'float', default: 3.65, min: 2.5, max: 5.0, unit: 'm' },
      { name: 'lanes', label: 'Lanes', type: 'int', default: 2, min: 1, max: 6, unit: 'lanes' },
    ],
    included: ['Carriageway & camber', 'Side drain & curb profile'],
  },

  // ---- Quantity Surveying & BOQ ----
  {
    id: 'qs-boq-package',
    generatorKey: null,
    name: 'NRM2 / SMM Bill of Quantities Package',
    discipline: 'qs',
    resourceType: 'measurement',
    description: 'Full editable BOQ with company details, rate buildup, takeoff linkage, and print/PDF export.',
    previewKind: 'boq',
    route: '/quantity/manual/boq',
    destinationLabel: 'BOQ Editor',
    offlineCapable: true,
    parameters: [
      { name: 'currency', label: 'Currency', type: 'select', default: 'KES', options: ['KES', 'USD', 'GBP', 'EUR'] },
    ],
    included: ['Editable company header', 'Sectional BOQ items', 'Print & PDF export'],
  },
  {
    id: 'qs-taking-off-sheet',
    generatorKey: null,
    name: 'Standard Taking-Off Dim Paper',
    discipline: 'qs',
    resourceType: 'measurement',
    description: 'Traditional 4-column dimension paper (Timesing, Dimension, Squaring, Description).',
    previewKind: 'boq',
    route: '/quantity/manual/taking-off',
    destinationLabel: 'Taking-Off Workspace',
    offlineCapable: true,
    parameters: [],
    included: ['Dim paper grid', 'BOQ bridge sync'],
  },
  {
    id: 'qs-substructure-package',
    generatorKey: null,
    name: 'Substructure & Foundation Takeoff',
    discipline: 'qs',
    resourceType: 'measurement',
    description: 'Excavation, blinding, strip/pad foundations, and foundation walling quantity package.',
    previewKind: 'footing',
    route: '/quantity/manual/substructure_works',
    destinationLabel: 'Substructure Takeoff',
    offlineCapable: true,
    parameters: [],
    included: ['Trench excavation', 'Concrete & formwork', 'DPC & hardcore'],
  },

  // ---- Surveying & Geospatial ----
  {
    id: 'surv-traverse-levelling',
    generatorKey: null,
    name: 'Traverse, Levelling & Tacheometry Suite',
    discipline: 'surveying',
    resourceType: 'preset',
    description: 'Bowditch traverse adjustment, rise-and-fall / HPC levelling, and chaining corrections.',
    previewKind: 'survey',
    route: '/surveying',
    destinationLabel: 'Surveying Calculator',
    offlineCapable: true,
    parameters: [
      { name: 'method', label: 'Adjustment', type: 'select', default: 'Bowditch', options: ['Bowditch', 'Transit'] },
    ],
    included: ['Levelling book', 'Traverse closure', '3-point resection'],
  },
  {
    id: 'surv-contour-terrain',
    generatorKey: null,
    name: 'DTM Contouring & Terrain Modeler',
    discipline: 'surveying',
    resourceType: 'parametric',
    description: 'Triangulated irregular network (TIN) and contour interpolation from spot heights.',
    previewKind: 'survey',
    route: '/surveying/contouring',
    destinationLabel: 'Terrain Modeler',
    offlineCapable: true,
    parameters: [
      { name: 'interval_m', label: 'Contour Interval', type: 'float', default: 0.5, min: 0.1, max: 5.0, unit: 'm' },
    ],
    included: ['Spot height import', 'Contour generation'],
  },

  // ---- Electrical & MEP ----
  {
    id: 'mep-electrical-layout',
    generatorKey: null,
    name: 'Electrical Layout & Load Preset',
    discipline: 'mep',
    resourceType: 'drawing',
    description: 'Lighting, power socket, and distribution board placement layout workspace.',
    previewKind: 'cad',
    route: '/drawing/electrical',
    destinationLabel: 'Electrical Workspace',
    offlineCapable: true,
    parameters: [],
    included: ['Symbol placement', 'Circuit grouping'],
  },

  // ---- Materials & Geotechnical ----
  {
    id: 'geotech-soil-mechanics',
    generatorKey: null,
    name: 'Soil Classification & Bearing Capacity',
    discipline: 'geotech',
    resourceType: 'preset',
    description: 'Atterberg limits, sieve analysis, shear strength, and Terzaghi bearing capacity checks.',
    previewKind: 'footing',
    route: '/surveying/soil-mechanics',
    destinationLabel: 'Soil Mechanics Module',
    offlineCapable: true,
    parameters: [],
    included: ['USCS / BS 5930 classification', 'Bearing capacity'],
  },
  {
    id: 'mat-timber-ec5',
    generatorKey: null,
    name: 'Eurocode 5 Timber Member Preset',
    discipline: 'geotech',
    resourceType: 'preset',
    description: 'Solid & glulam timber bending, shear, and bearing design to Eurocode 5.',
    previewKind: 'beam',
    route: '/structural/manual/Timber_design',
    destinationLabel: 'Timber Design',
    offlineCapable: true,
    parameters: [
      { name: 'strength_class', label: 'Strength Class', type: 'select', default: 'C24', options: ['C16', 'C24', 'GL24h', 'GL28h'] },
    ],
    included: ['Load duration kmod', 'Service class factors'],
  },
  {
    id: 'mat-masonry-ec6',
    generatorKey: null,
    name: 'Eurocode 6 Masonry Wall Preset',
    discipline: 'geotech',
    resourceType: 'preset',
    description: 'Unreinforced masonry wall vertical & lateral load capacity check to Eurocode 6.',
    previewKind: 'retaining',
    route: '/structural/manual/Masonry_design',
    destinationLabel: 'Masonry Design',
    offlineCapable: true,
    parameters: [],
    included: ['Slenderness reduction', 'Unit & mortar strength'],
  },

  // ---- BIM / IFC Resources ----
  {
    id: 'bim-ifc-coordination',
    generatorKey: null,
    name: 'IFC 2x3 / IFC4 BIM Coordination Model',
    discipline: 'structural',
    resourceType: 'bim',
    description: 'ThatOpen + web-ifc 3D BIM workspace with spatial hierarchy, property sets, and sectioning.',
    previewKind: 'bim',
    route: '/visualise',
    destinationLabel: 'BIM / IFC Workspace',
    offlineCapable: true,
    parameters: [],
    included: ['IFC upload & parsing', 'Storey hierarchy', 'Property-set inspector'],
  },
  {
    id: 'bim-structural-3d',
    generatorKey: null,
    name: 'Canonical Structural 3D Model View',
    discipline: 'structural',
    resourceType: 'bim',
    description: 'Z-up Three.js structural model viewer linked to canonical elements and solver diagrams.',
    previewKind: 'frame',
    route: '/interop/cad-bim',
    routeState: { initialTab: '3d' },
    destinationLabel: 'Structural 3D View',
    offlineCapable: true,
    parameters: [],
    included: ['Canonical member boxes', 'Deformed & force overlays'],
  },
];

/**
 * Merge backend `/api/cad-ifc/generators` metadata onto the local starter manifest
 * without duplicating entries or losing route mappings.
 */
export function mergeBackendGenerators(starterList, backendGenerators) {
  if (!Array.isArray(backendGenerators) || backendGenerators.length === 0) {
    return starterList;
  }
  const byKey = new Map(starterList.map((r) => [r.generatorKey || r.id, r]));
  const merged = starterList.map((item) => {
    if (!item.generatorKey) return item;
    const remote = backendGenerators.find((g) => g.key === item.generatorKey);
    if (!remote) return item;
    return {
      ...item,
      name: remote.label || item.name,
      description: remote.description || item.description,
      parameters: Array.isArray(remote.parameters) && remote.parameters.length > 0
        ? remote.parameters
        : item.parameters,
      backendSynced: true,
    };
  });

  // Add any newly discovered backend generators that aren't in starterList yet
  for (const g of backendGenerators) {
    if (!byKey.has(g.key)) {
      merged.push({
        id: `gen-${g.key}`,
        generatorKey: g.key,
        name: g.label || g.key,
        discipline: 'structural',
        resourceType: 'parametric',
        description: g.description || 'Parametric backend structural generator.',
        previewKind: 'frame',
        route: '/interop/cad-bim',
        routeState: { initialTab: '3d', generatorKey: g.key },
        destinationLabel: 'CAD / BIM Workbench',
        offlineCapable: false,
        supportsInlineGenerate: true,
        parameters: g.parameters || [],
        included: ['Backend parametric generator'],
        backendSynced: true,
      });
    }
  }
  return merged;
}
