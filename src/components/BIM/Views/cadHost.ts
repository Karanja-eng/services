import { createContext, useContext } from 'react';

/** Minimal DXF entity dict as returned by /api/bim/cut-section. */
export interface DxfEntity {
  type: string;
  layer: string;
  [key: string]: unknown;
}

export interface ModelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PlanPoint {
  x: number;
  y: number;
}

/**
 * The ONLY surface these components use to talk to MLightCAD.
 * Implement it once around your MLightCAD instance and provide it with
 * <CadHostContext.Provider value={host}>. Nothing else in the Section system
 * imports MLightCAD.
 */
export interface CadHost {
  createTemporaryLayer(name: string): void;
  removeLayer(name: string): void;
  clearLayer(name: string): void;
  addEntities(layer: string, entities: DxfEntity[]): void;
  getModelBounds(): ModelBounds;
  /** Pointer events in the active PLAN view, in model mm. Return an unsubscribe fn. */
  onPlanPointerDown(cb: (p: PlanPoint) => void): () => void;
  onPlanPointerMove(cb: (p: PlanPoint) => void): () => void;
}

export const CadHostContext = createContext<CadHost | null>(null);

export function useCadHost(): CadHost {
  const host = useContext(CadHostContext);
  if (!host) {
    throw new Error('CadHostContext.Provider is missing: wrap the BIM viewer in <CadHostContext.Provider value={host}>.');
  }
  return host;
}
