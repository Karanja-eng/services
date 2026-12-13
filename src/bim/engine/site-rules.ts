import type { Polygon, SiteFootprint, SitePlot, Vec2 } from './bim-contract';
import { add2, cross2, len2, mul2, sub2 } from './geom-core';
import { ensureCCW, polyArea, polygonBoolean } from './geom-poly';
import {
  plotRatio,
  pointInSitePolygon,
  setbackOffset,
  siteCoveragePercent,
  sitePolygonArea,
  type SitePointLike,
} from './site-math';
import { footprintSitePolygon } from './site-transform';

export interface SetbackRulesConfig {
  front?: number;
  rear?: number;
  left?: number;
  right?: number;
  default: number;
  maxCoveragePct?: number;
  maxPlotRatio?: number;
  label?: string;
}

export interface FootprintValidationResult {
  insideSetback: boolean;
  coveragePct: number;
  plotRatio: number;
  setbackPolygon: SitePointLike[];
  violations: string[];
  disclaimer: string;
}

export const DEFAULT_RULES_DISCLAIMER = 'verify against county/planning rules';

function hasCustomEdges(rules: SetbackRulesConfig): boolean {
  return (
    rules.front !== undefined ||
    rules.rear !== undefined ||
    rules.left !== undefined ||
    rules.right !== undefined
  );
}

/**
 * Compute inward setback polygon. Uses uniform `setbackOffset` when no per-edge
 * overrides are set; for 4-edge plots with front/right/rear/left overrides,
 * shifts each edge inward along its inward normal and intersects adjacent lines.
 */
export function computeSetbackPolygon(plot: SitePlot, rules: SetbackRulesConfig): SitePointLike[] {
  if (!hasCustomEdges(rules) || plot.vertices.length !== 4) {
    return setbackOffset(plot.vertices, Math.max(0, rules.default));
  }
  const ring = ensureCCW(plot.vertices.map(v => ({ x: v.e, y: v.n })));
  const edgeDists = [
    rules.front ?? rules.default,
    rules.right ?? rules.default,
    rules.rear ?? rules.default,
    rules.left ?? rules.default,
  ];
  const lines: Array<{ p: Vec2; d: Vec2 }> = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 4]!;
    const d = sub2(b, a);
    const L = len2(d);
    if (L < 1e-9) return [];
    const inward = { x: -d.y / L, y: d.x / L };
    const dist = Math.max(0, edgeDists[i]!);
    lines.push({ p: add2(a, mul2(inward, dist)), d });
  }
  const out: SitePointLike[] = [];
  for (let i = 0; i < 4; i++) {
    const l1 = lines[(i + 3) % 4]!;
    const l2 = lines[i]!;
    const den = cross2(l1.d, l2.d);
    if (Math.abs(den) < 1e-12) return [];
    const t = cross2(sub2(l2.p, l1.p), l2.d) / den;
    const pt = add2(l1.p, mul2(l1.d, t));
    out.push({ e: pt.x, n: pt.y });
  }
  return sitePolygonArea(out) > 1e-6 ? out : [];
}

/**
 * Validate a building footprint (or list of footprints) against plot boundary,
 * setback rules, coverage %, and plot ratio.
 */
export function validateFootprint(
  footprint: SiteFootprint | ReadonlyArray<Vec2>,
  plot: SitePlot,
  rules: SetbackRulesConfig,
  opts: { storeys?: number; allFootprints?: ReadonlyArray<SiteFootprint> } = {},
): FootprintValidationResult {
  const disclaimer = rules.label ?? DEFAULT_RULES_DISCLAIMER;
  const fpRing = Array.isArray(footprint) ? footprint : footprintSitePolygon(footprint as SiteFootprint);
  const setbackPolygon = computeSetbackPolygon(plot, rules);
  const violations: string[] = [];

  let insideSetback = setbackPolygon.length >= 3 && fpRing.length >= 3;
  if (!insideSetback) {
    violations.push(`Setback polygon collapsed or invalid (${disclaimer})`);
  } else {
    for (const v of fpRing) {
      if (pointInSitePolygon(v, setbackPolygon) === 'out') {
        insideSetback = false;
        break;
      }
    }
    if (insideSetback) {
      // Also check boolean difference (footprint - setback) is empty for non-convex cases
      const fpPoly: Polygon = { outer: ensureCCW(fpRing), holes: [] };
      const sbPoly: Polygon = { outer: ensureCCW(setbackPolygon.map(p => ({ x: p.e, y: p.n }))), holes: [] };
      const outside = polygonBoolean([fpPoly], [sbPoly], 'difference');
      const outArea = outside.reduce((s, pg) => s + Math.abs(polyArea(pg.outer)), 0);
      if (outArea > 1e-4) insideSetback = false;
    }
    if (!insideSetback) {
      violations.push(`Footprint encroaches into setback zone (${disclaimer})`);
    }
  }

  const footprintsForCov = opts.allFootprints ?? (Array.isArray(footprint) ? [fpRing] : [footprint as SiteFootprint]);
  const coveragePct = siteCoveragePercent(plot, footprintsForCov);
  if (rules.maxCoveragePct !== undefined && coveragePct > rules.maxCoveragePct) {
    violations.push(`Site coverage ${coveragePct.toFixed(1)}% exceeds limit ${rules.maxCoveragePct}% (${disclaimer})`);
  }

  const fpArea = sitePolygonArea(fpRing);
  const ratio = plotRatio(plot, fpArea * Math.max(1, opts.storeys ?? 1));
  if (rules.maxPlotRatio !== undefined && ratio > rules.maxPlotRatio) {
    violations.push(`Plot ratio ${ratio.toFixed(2)} exceeds limit ${rules.maxPlotRatio} (${disclaimer})`);
  }

  return {
    insideSetback,
    coveragePct,
    plotRatio: ratio,
    setbackPolygon,
    violations,
    disclaimer,
  };
}
