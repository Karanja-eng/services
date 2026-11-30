/**
 * Fundi Studio — Structural Workspace Constants & Types
 * Strictly <= 100 lines per code modularity rule.
 */

export const WORKSPACE_STAGES = Object.freeze([
  { id: 'model', label: 'Model', description: 'Create and edit building geometry' },
  { id: 'loads', label: 'Loads', description: 'Define dead, imposed and lateral loads' },
  { id: 'analysis', label: 'Analysis', description: 'Execute solver and inspect response' },
  { id: 'design', label: 'Design', description: 'Capacity checks and governing actions' },
  { id: 'members', label: 'Members', description: 'Inspect and design individual elements' },
  { id: 'reports', label: 'Reports', description: 'Generate structural engineering outputs' },
]);

export const VIEW_MODES = Object.freeze({
  VIEW_3D: '3d',
  GRID_PLAN: 'grid_plan',
  WIREFRAME: 'wireframe',
  CAD: 'cad',
  IFC_BIM: 'ifc_bim',
  CAD_DRAWING: 'cad_drawing',
});

export const ANALYSIS_RESULT_MODES = Object.freeze({
  UNDEFORMED: 'undeformed',
  DEFORMED: 'deformed',
  MOMENT: 'moment',
  SHEAR: 'shear',
  AXIAL: 'axial',
  REACTIONS: 'reactions',
  DISPLACEMENT: 'displacement',
});

export const SAVE_STATUSES = Object.freeze({
  SAVED: 'saved',
  SAVING: 'saving',
  UNSAVED: 'unsaved',
  CONFLICT: 'conflict',
  FAILED: 'failed',
});

export const DEFAULT_LOAD_COMBINATIONS = Object.freeze([
  { id: 'uls_comb_1', name: '1.4 Gk + 1.6 Qk (BS 8110 ULS)', gammaG: 1.4, gammaQ: 1.6 },
  { id: 'uls_comb_2', name: '1.35 Gk + 1.5 Qk (EN 1990 ULS)', gammaG: 1.35, gammaQ: 1.5 },
  { id: 'sls_comb_1', name: '1.0 Gk + 1.0 Qk (Characteristic SLS)', gammaG: 1.0, gammaQ: 1.0 },
]);
