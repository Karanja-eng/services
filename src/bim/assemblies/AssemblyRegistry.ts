import type {
  BIMElement,
  BIMModel,
  BIMStoreAPI,
  Discipline,
  Id,
  MeshData,
  PropValue,
  ProxyElement,
  Vec2,
} from '../engine/bim-contract';
import { Commands, newId } from '../engine/bim-store';
import type { PropertyField } from '../engine/property-schema';
import type { QuantityRule } from '../QuantityEngine';

export interface AssemblyBuildContext {
  storeyId: Id;
  origin: Vec2;
  rotation: number;
  model: BIMModel;
}

export interface AssemblyInstanceMeta {
  assemblyId: string;
  params: Record<string, PropValue>;
  origin: Vec2;
  rotation: number;
  storeyId: Id;
  revision: number;
}

export interface AssemblyDef {
  id: string;
  label: string;
  tool: string; // launcher route
  discipline: Discipline;
  paramSchema: PropertyField[];
  defaults(): Record<string, PropValue>;
  build(
    params: Record<string, PropValue>,
    ctx: AssemblyBuildContext,
  ): { elements: BIMElement[] };
  proxyMesh?(el: ProxyElement): MeshData[];
  quantityRules?: QuantityRule[];
  drawingTargets?: string[];
}

const REGISTRY = new Map<string, AssemblyDef>();

export function registerAssembly(def: AssemblyDef): void {
  REGISTRY.set(def.id, def);
}

export function getAssembly(id: string): AssemblyDef | undefined {
  return REGISTRY.get(id);
}

export function listAssemblies(): AssemblyDef[] {
  return [...REGISTRY.values()];
}

export function getAssemblyInstances(
  model: BIMModel,
): Record<string, AssemblyInstanceMeta> {
  const custom = model.meta?.custom as Record<string, unknown> | undefined;
  const raw = custom?.assemblies as Record<string, AssemblyInstanceMeta> | undefined;
  return raw && typeof raw === 'object' ? { ...raw } : {};
}

export function getAssemblyQuantityRules(): QuantityRule[] {
  const out: QuantityRule[] = [];
  for (const def of REGISTRY.values()) {
    if (def.quantityRules?.length) out.push(...def.quantityRules);
  }
  return out;
}

/** Extra mesh builder for buildModelMeshes(model, [buildAssemblyMeshes]). */
export function buildAssemblyMeshes(el: BIMElement): MeshData[] | null {
  if (el.kind !== 'proxy') return null;
  const def = REGISTRY.get(el.assemblyId);
  if (!def?.proxyMesh) return null;
  return def.proxyMesh(el);
}

export interface ApplyAssemblyResult {
  instanceId: Id;
  elementIds: Id[];
  detachedIds: Id[];
}

/**
 * Instantiate or re-parameterise an Assembly in ONE undoable transaction.
 * Preserves existing element IDs where `props.assemblyKey` matches.
 * Skips any child where `props.assemblyDetached === true` and reports it.
 */
export function applyAssembly(
  store: BIMStoreAPI,
  assemblyId: string,
  params: Record<string, PropValue>,
  ctx: Omit<AssemblyBuildContext, 'model'>,
  existingInstanceId?: Id,
): ApplyAssemblyResult {
  const def = REGISTRY.get(assemblyId);
  if (!def) throw new Error(`Unknown assembly: ${assemblyId}`);

  const instanceId = existingInstanceId ?? newId('asm');
  const modelBefore = store.getModel();
  const prevInstances = getAssemblyInstances(modelBefore);
  const prevMeta = prevInstances[instanceId];
  const revision = (prevMeta?.revision ?? 0) + 1;

  const built = def.build(params, { ...ctx, model: modelBefore });

  // Index existing elements belonging to this assembly instance
  const existingChildren = modelBefore.elements.filter(
    (e) => e.props?.assembly === instanceId,
  );
  const detachedIds: Id[] = [];
  const detachedKeys = new Set<string>();
  const keyToOldId = new Map<string, Id>();
  const toRemoveIds: Id[] = [];

  for (const child of existingChildren) {
    const key = typeof child.props?.assemblyKey === 'string' ? child.props.assemblyKey : '';
    if (child.props?.assemblyDetached === true) {
      detachedIds.push(child.id);
      if (key) detachedKeys.add(key);
    } else {
      toRemoveIds.push(child.id);
      if (key) keyToOldId.set(key, child.id);
    }
  }

  const finalElements: BIMElement[] = [];
  for (let i = 0; i < built.elements.length; i++) {
    const el = built.elements[i]!;
    const aKey =
      typeof el.props?.assemblyKey === 'string' ? el.props.assemblyKey : `part_${i}`;
    if (detachedKeys.has(aKey)) continue;
    const stableId = keyToOldId.get(aKey) ?? el.id ?? newId(el.kind);
    finalElements.push({
      ...el,
      id: stableId,
      props: {
        ...el.props,
        assembly: instanceId,
        assemblyId,
        assemblyKey: aKey,
      },
    } as BIMElement);
  }

  const nextInstances: Record<string, AssemblyInstanceMeta> = {
    ...prevInstances,
    [instanceId]: {
      assemblyId,
      params: { ...params },
      origin: { ...ctx.origin },
      rotation: ctx.rotation,
      storeyId: ctx.storeyId,
      revision,
    },
  };

  store.transaction(`${prevMeta ? 'Update' : 'Place'} ${def.label}`, (tx) => {
    if (toRemoveIds.length) {
      tx.execute(Commands.removeElements(toRemoveIds));
    }
    if (finalElements.length) {
      tx.execute(Commands.addElements(finalElements));
    }
    tx.execute(
      Commands.updateMeta({
        custom: {
          ...modelBefore.meta.custom,
          assemblies: nextInstances as unknown as PropValue,
        },
      }),
    );
  });

  return {
    instanceId,
    elementIds: finalElements.map((e) => e.id),
    detachedIds,
  };
}
