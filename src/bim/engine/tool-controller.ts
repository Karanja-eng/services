import type { DrawEntity, Tool, ToolContext, Vec2 } from './bim-contract';
import { ArcTool, CircleTool, DrawTool, LineTool, PolylineTool, RectangleTool, SplineTool, type PickEntity } from './tools';

export type ToolName = 'line' | 'polyline' | 'arc' | 'rectangle' | 'circle' | 'spline';
export const ALIASES: Readonly<Record<string, ToolName>> = {
  l: 'line', line: 'line', pl: 'polyline', pline: 'polyline', polyline: 'polyline', a: 'arc', arc: 'arc',
  rec: 'rectangle', rectang: 'rectangle', rectangle: 'rectangle', c: 'circle', circle: 'circle', spl: 'spline', spline: 'spline',
};

export class ToolController {
  private tool: Tool | null = null;
  private last: Tool | null = null;
  private escaped = false;
  private disposed = false;
  private readonly cache = new Map<ToolName, Tool>();
  private readonly listeners = new Set<() => void>();
  constructor(private ctx: ToolContext, private readonly opts: { pickEntity?: PickEntity; unit?: number } = {}) {}
  get activeTool(): Tool | null { return this.tool; }
  setContext(ctx: ToolContext): void { this.ctx = ctx; }
  private create(n: ToolName): Tool { const u = this.opts.unit; switch (n) { case 'line': return new LineTool(u); case 'polyline': return new PolylineTool(u);
      case 'arc': return new ArcTool(u); case 'rectangle': return new RectangleTool(u); case 'circle': return new CircleTool(this.opts.pickEntity, u);
      case 'spline': return new SplineTool(u); } }
  setTool(t: string | Tool | null): boolean { if (this.disposed) return false; let next: Tool | null = null; if (typeof t === 'string') { const key = t.trim().toLowerCase();
      const name = Object.prototype.hasOwnProperty.call(ALIASES, key) ? ALIASES[key] : undefined; if (!name) return false; next = this.cache.get(name) ?? this.create(name);
      this.cache.set(name, next); } else next = t; this.tool?.cancel(); this.tool = next; this.last = next ?? this.last; this.escaped = false; this.changed(); return true; }
  private run(fn: (t: Tool) => void): void { if (!this.tool || this.disposed) return; this.escaped = false; fn(this.tool); this.changed(); }
  pointerMove(p: Vec2): void { this.run(t => t.pointerMove(this.ctx, p)); }
  pointerDown(p: Vec2, button: 0 | 1 | 2 = 0): void { if (button === 2) this.run(t => t.finish(this.ctx)); else if (button === 0) this.run(t => t.pointerDown(this.ctx, p, button)); }
  key(key: string): void { if (key === 'Escape') this.escape(); else if (key === 'Enter') this.run(t => t.finish(this.ctx)); else if (key === ' ') this.space();
    else this.run(t => t.key(this.ctx, key)); }
  text(input: string): void { if (this.tool) this.run(t => t.text(this.ctx, input)); else this.setTool(input); }
  private escape(): void { if (!this.tool) return; if (this.escaped) { this.setTool(null); return; } this.tool.cancel(); this.escaped = true; this.changed(); }
  private space(): void { if (!this.tool) { if (this.last) this.setTool(this.last); } else if (this.tool instanceof DrawTool && this.tool.busy) this.run(t => t.finish(this.ctx)); }
  previewEntities(): DrawEntity[] { return this.tool?.preview() ?? []; }
  getPrompt(): string { return this.tool?.prompt() ?? 'Command:'; }
  getFields(): { name: string; value: string }[] { return this.tool?.fields() ?? []; }
  getWarning(): string | null { return this.tool instanceof DrawTool ? this.tool.warning : null; }
  onChange(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private changed(): void { for (const l of this.listeners) l(); }
  dispose(): void { this.tool?.cancel(); this.tool = this.last = null; this.cache.clear(); this.listeners.clear(); this.disposed = true; }
}
