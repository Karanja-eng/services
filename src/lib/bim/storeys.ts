/** Shape of FragmentsModel.getSpatialStructure() nodes. */
export interface SpatialNode {
  category?: string | null;
  localId?: number | null;
  children?: SpatialNode[];
}

export interface VisibilityModel {
  getSpatialStructure(): Promise<SpatialNode>;
  getLocalIdsByGuids(guids: string[]): Promise<(number | null)[]>;
  setVisible(localIds: number[] | undefined, visible: boolean): Promise<void>;
  resetVisible(): Promise<void>;
}

function find(node: SpatialNode, localId: number): SpatialNode | null {
  if (node.localId === localId) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, localId);
    if (hit) return hit;
  }
  return null;
}

function collect(node: SpatialNode, out: Set<number>): Set<number> {
  if (typeof node.localId === 'number') out.add(node.localId);
  for (const child of node.children ?? []) collect(child, out);
  return out;
}

/**
 * Shows only the storey with this IFC GUID. null restores everything.
 * Returns false, leaving everything visible, if the GUID is not in the model.
 */
export async function applyStoreyIsolation(model: VisibilityModel, storeyGuid: string | null): Promise<boolean> {
  if (!storeyGuid) {
    await model.resetVisible();
    return true;
  }
  const [localId] = await model.getLocalIdsByGuids([storeyGuid]);
  const node = localId == null ? null : find(await model.getSpatialStructure(), localId);
  if (!node) {
    await model.resetVisible();
    return false;
  }
  await model.setVisible(undefined, false);
  await model.setVisible([...collect(node, new Set())], true);
  return true;
}
