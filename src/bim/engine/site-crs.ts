import proj4 from 'proj4';
import type { Vec2 } from './bim-contract';

export interface CrsInfo {
  epsg: number;
  code: string;
  name: string;
  datum: 'WGS84' | 'Arc1960';
  units: 'deg' | 'm';
  zone?: number;
  proj4: string;
}

export interface CrsPoint {
  e: number;
  n: number;
}

/**
 * Official EPSG / PROJ registry definitions (verified against pyproj 3.8.0 / PROJ):
 * - Clarke 1880 (RGS): a=6378249.145, rf=293.465
 * - Arc 1960 to WGS 84 (2) — Kenya & Tanzania (EPSG:1123): +towgs84=-157,-2,-299,0,0,0,0
 */
const SUPPORTED_CRS: ReadonlyArray<CrsInfo> = [
  {
    epsg: 4326,
    code: 'EPSG:4326',
    name: 'WGS 84 (Geographic)',
    datum: 'WGS84',
    units: 'deg',
    proj4: '+proj=longlat +datum=WGS84 +no_defs +type=crs',
  },
  {
    epsg: 4210,
    code: 'EPSG:4210',
    name: 'Arc 1960 (Geographic)',
    datum: 'Arc1960',
    units: 'deg',
    proj4: '+proj=longlat +a=6378249.145 +rf=293.465 +towgs84=-157,-2,-299,0,0,0,0 +no_defs +type=crs',
  },
  {
    epsg: 21036,
    code: 'EPSG:21036',
    name: 'Arc 1960 / UTM zone 36S',
    datum: 'Arc1960',
    units: 'm',
    zone: 36,
    proj4: '+proj=utm +zone=36 +south +a=6378249.145 +rf=293.465 +towgs84=-157,-2,-299,0,0,0,0 +units=m +no_defs +type=crs',
  },
  {
    epsg: 21037,
    code: 'EPSG:21037',
    name: 'Arc 1960 / UTM zone 37S',
    datum: 'Arc1960',
    units: 'm',
    zone: 37,
    proj4: '+proj=utm +zone=37 +south +a=6378249.145 +rf=293.465 +towgs84=-157,-2,-299,0,0,0,0 +units=m +no_defs +type=crs',
  },
  {
    epsg: 32736,
    code: 'EPSG:32736',
    name: 'WGS 84 / UTM zone 36S',
    datum: 'WGS84',
    units: 'm',
    zone: 36,
    proj4: '+proj=utm +zone=36 +south +datum=WGS84 +units=m +no_defs +type=crs',
  },
  {
    epsg: 32737,
    code: 'EPSG:32737',
    name: 'WGS 84 / UTM zone 37S',
    datum: 'WGS84',
    units: 'm',
    zone: 37,
    proj4: '+proj=utm +zone=37 +south +datum=WGS84 +units=m +no_defs +type=crs',
  },
];

const CRS_MAP = new Map<number, CrsInfo>(SUPPORTED_CRS.map(c => [c.epsg, c]));

for (const crs of SUPPORTED_CRS) {
  proj4.defs(crs.code, crs.proj4);
}

function resolveCode(epsg: number): string {
  const info = CRS_MAP.get(epsg);
  if (!info) throw new Error(`Unsupported EPSG code: ${epsg}`);
  return info.code;
}

/**
 * Transform a point { e, n } (or { x, y }) from `fromEpsg` to `toEpsg`.
 * For geographic CRS (4326, 4210), `e` is longitude (deg) and `n` is latitude (deg).
 */
export function transform(pt: CrsPoint | Vec2, fromEpsg: number, toEpsg: number): CrsPoint {
  const x = 'e' in pt ? pt.e : pt.x;
  const y = 'n' in pt ? pt.n : pt.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('Invalid coordinates for CRS transform');
  }
  const src = resolveCode(fromEpsg);
  const dst = resolveCode(toEpsg);
  if (fromEpsg === toEpsg) return { e: x, n: y };
  const [outE, outN] = proj4(src, dst, [x, y]);
  return { e: outE, n: outN };
}

/** Pick UTM zone (1..60) and southern-hemisphere EPSG for a given longitude. */
export function pickUtmZone(
  lon: number,
  datum: 'WGS84' | 'Arc1960' = 'WGS84',
  lat = -1,
): { zone: number; hemisphere: 'N' | 'S'; epsg: number } {
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`Invalid longitude: ${lon}`);
  }
  const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  let epsg: number;
  if (datum === 'Arc1960') {
    if (zone !== 36 && zone !== 37) {
      throw new Error(`Arc 1960 UTM is only registered for zones 36S/37S (got zone ${zone})`);
    }
    epsg = zone === 36 ? 21036 : 21037;
  } else {
    epsg = (hemisphere === 'N' ? 32600 : 32700) + zone;
  }
  return { zone, hemisphere, epsg };
}

/** List all supported CRS definitions registered in proj4. */
export function listSupportedCrs(): CrsInfo[] {
  return SUPPORTED_CRS.map(c => ({ ...c }));
}
