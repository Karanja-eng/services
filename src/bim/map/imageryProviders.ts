import { transform } from '../engine/site-crs';

export type ImageryProviderType = 'raster-xyz' | 'vector-style' | 'local-image';

export interface ImageryProvider {
  id: string;
  name: string;
  type: ImageryProviderType;
  urlTemplate: string;
  attribution: string;
  maxZoom: number;
  requiresKey: boolean;
  licenceNote: string;
  /** For 'local-image': [topLeft, topRight, bottomRight, bottomLeft] in [lon, lat] (WGS84). */
  coordinatesWgs84?: [[number, number], [number, number], [number, number], [number, number]];
}

export const MAP_PRELIMINARY_BANNER = 'PRELIMINARY – digitised from imagery, not a survey';

const DEFAULT_PROVIDERS: ImageryProvider[] = [
  {
    id: 'osm-standard',
    name: 'OpenStreetMap Standard',
    type: 'raster-xyz',
    urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
    requiresKey: false,
    licenceNote: 'check provider tile usage terms before production use',
  },
];

const customProviders = new Map<string, ImageryProvider>();

export function listImageryProviders(): ImageryProvider[] {
  return [...DEFAULT_PROVIDERS, ...customProviders.values()].map(p => ({ ...p }));
}

export function getImageryProvider(id: string): ImageryProvider | undefined {
  return DEFAULT_PROVIDERS.find(p => p.id === id) ?? customProviders.get(id);
}

export function registerCustomXyzProvider(opts: {
  id: string;
  name: string;
  urlTemplate: string;
  apiKey?: string;
  attribution?: string;
  maxZoom?: number;
  licenceNote?: string;
}): ImageryProvider {
  const url = opts.apiKey ? opts.urlTemplate.replace('{key}', encodeURIComponent(opts.apiKey)) : opts.urlTemplate;
  const provider: ImageryProvider = {
    id: opts.id,
    name: opts.name,
    type: 'raster-xyz',
    urlTemplate: url,
    attribution: opts.attribution ?? 'Custom XYZ Provider',
    maxZoom: opts.maxZoom ?? 20,
    requiresKey: Boolean(opts.apiKey),
    licenceNote: opts.licenceNote ?? 'check provider tile usage terms before production use',
  };
  customProviders.set(provider.id, provider);
  return provider;
}

export function registerLocalImageOverlay(opts: {
  id: string;
  name: string;
  imageUrl: string;
  cornersEpsg: number;
  /** Corners in [topLeft, topRight, bottomRight, bottomLeft] order in `cornersEpsg`. */
  corners: [
    { e: number; n: number },
    { e: number; n: number },
    { e: number; n: number },
    { e: number; n: number },
  ];
}): ImageryProvider {
  const wgsCorners = opts.corners.map(c => {
    const p = transform(c, opts.cornersEpsg, 4326);
    return [p.e, p.n] as [number, number];
  }) as [[number, number], [number, number], [number, number], [number, number]];

  const provider: ImageryProvider = {
    id: opts.id,
    name: opts.name,
    type: 'local-image',
    urlTemplate: opts.imageUrl,
    attribution: 'Local georeferenced overlay',
    maxZoom: 22,
    requiresKey: false,
    licenceNote: 'User-supplied local image overlay',
    coordinatesWgs84: wgsCorners,
  };
  customProviders.set(provider.id, provider);
  return provider;
}

export function clearCustomImageryProviders(): void {
  customProviders.clear();
}
