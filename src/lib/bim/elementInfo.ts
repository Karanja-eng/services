export interface ElementInfo {
  type: string;
  dimensions: Record<string, number>;
  /** 'quantities' = from IFC (project units). 'bounding-box' = axis-aligned estimate. */
  dimensionSource: 'quantities' | 'bounding-box';
  material: string[];
  ifc_guid: string;
}

type Raw = Record<string, any>;

const QUANTITY_KEYS = ['LengthValue', 'AreaValue', 'VolumeValue'];

export function toElementInfo(item: Raw, boxSize: { x: number; y: number; z: number } | null): ElementInfo {
  const quantities: Record<string, number> = {};
  const materials = new Set<string>();

  const visit = (node: unknown, inMaterial: boolean, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      node.forEach((n) => visit(n, inMaterial, depth));
      return;
    }
    const raw = node as Raw;
    const category = String(raw._category?.value ?? '');
    if (inMaterial && category === 'IFCMATERIAL' && raw.Name?.value) materials.add(String(raw.Name.value));
    for (const key of QUANTITY_KEYS) {
      const value = raw[key]?.value;
      if (typeof value === 'number' && raw.Name?.value) quantities[String(raw.Name.value)] = value;
    }
    for (const [key, child] of Object.entries(raw)) {
      if (child && typeof child === 'object') visit(child, inMaterial || key === 'HasAssociations', depth + 1);
    }
  };
  visit(item, false, 0);

  const fromIfc = Object.keys(quantities).length > 0;
  return {
    type: String(item._category?.value ?? 'UNKNOWN'),
    dimensions: fromIfc
      ? quantities
      : boxSize
        ? { 'X': boxSize.x, 'Y (up)': boxSize.y, 'Z': boxSize.z }
        : {},
    dimensionSource: fromIfc ? 'quantities' : 'bounding-box',
    material: [...materials],
    ifc_guid: String(item._guid?.value ?? ''),
  };
}
