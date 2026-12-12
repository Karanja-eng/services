import { MoveTool, RotateTool, CopyTool, MirrorTool, ArrayTool, ScaleTool, type TransformHost, type TransformToolApi } from './transform-2d';

export type DraftToolName = 'move' | 'rotate' | 'copy' | 'mirror' | 'array' | 'scale';
export type ToolName = DraftToolName | 'gizmo.translate' | 'gizmo.rotate' | 'gizmo.scale';
export const toolFactories: Readonly<Record<DraftToolName, (h: TransformHost) => TransformToolApi>> = {
  move: h => new MoveTool(h), rotate: h => new RotateTool(h), copy: h => new CopyTool(h),
  mirror: h => new MirrorTool(h), array: h => new ArrayTool(h), scale: h => new ScaleTool(h),
};
const DEFAULTS: readonly (readonly [string, ToolName])[] = [
  ['M', 'move'], ['RO', 'rotate'], ['CO', 'copy'], ['MI', 'mirror'], ['AR', 'array'], ['SC', 'scale'],
  ['W', 'gizmo.translate'], ['E', 'gizmo.rotate'], ['R', 'gizmo.scale']];
const isName = (t: string): t is ToolName => DEFAULTS.some(([, n]) => n === t);
const norm = (a: string): string => a.trim().toUpperCase();

export interface ShortcutMap {
  resolve(alias: string): ToolName | null;
  set(alias: string, tool: string, replace?: boolean): boolean;
  remove(alias: string): boolean;
  entries(): [string, ToolName][];
  readonly warnings: readonly string[];
}
export function createShortcutMap(overrides: Readonly<Record<string, string>> = {}): ShortcutMap {
  const map = new Map<string, ToolName>(DEFAULTS), warnings: string[] = [], seen = new Set<string>();
  const set = (alias: string, tool: string, replace = false): boolean => {
    const a = norm(alias), old = map.get(a);
    if (!a || /\s/.test(a) || !isName(tool) || (old !== undefined && old !== tool && !replace)) return false;
    map.set(a, tool);
    return true;
  };
  for (const [alias, tool] of Object.entries(overrides)) {
    const a = norm(alias);
    if (!seen.has(a) && set(a, tool, true)) seen.add(a);
    else warnings.push(`Ignored shortcut "${alias}" -> "${tool}"`);
  }
  return {
    resolve: a => map.get(norm(a)) ?? null,
    set,
    remove: a => map.delete(norm(a)),
    entries: () => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    warnings,
  };
}