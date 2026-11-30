jest.mock('axios', () => ({
  get: jest.fn(() => Promise.resolve({ data: {} })),
  post: jest.fn(() => Promise.resolve({ data: {} })),
}));

import { generateCanonicalFrameElements } from '../StructuralWelcomeScreen';
import { builderToCanonicalModel } from '../../ReinforcedConcrete/FramedandTall/builderModelAdapter';
import { buildCanonicalBoxes } from '../../interop/modelGeometry';
import { generateSteelTemplateElements } from '../steelAdapter';

describe('Structure Builder canonical model & geometry integrity', () => {
  test('RC 2-storey template produces columns, beams, and slabs with zero skipped elements', () => {
    const elements = generateCanonicalFrameElements({
      storeys: 2,
      storeyHeight: 3.2,
      baysX: 3,
      baysY: 2,
      spacingX: 5.0,
      spacingY: 4.5,
      material: 'concrete',
    });

    const cols = elements.filter((e) => e.type === 'column');
    const beams = elements.filter((e) => e.type === 'beam');
    const slabs = elements.filter((e) => e.type === 'slab');

    expect(cols.length).toBe(24);
    expect(beams.length).toBe(34);
    expect(slabs.length).toBe(12);

    const { model, skipped } = builderToCanonicalModel({ elements });
    expect(skipped).toEqual([]);

    const { boxes, unresolved } = buildCanonicalBoxes(model);
    expect(unresolved).toEqual([]);
    expect(boxes.length).toBe(elements.length);

    const ifcClasses = new Set(boxes.map((b) => b.ifcClass));
    expect(ifcClasses.has('IfcColumn')).toBe(true);
    expect(ifcClasses.has('IfcBeam')).toBe(true);
    expect(ifcClasses.has('IfcSlab')).toBe(true);
  });

  test('Steel template elements preserve section & material into canonical boxes', () => {
    const { elements } = generateSteelTemplateElements('steel-pratt-truss');
    expect(elements.length).toBeGreaterThan(0);

    const { model, skipped } = builderToCanonicalModel({ elements });
    expect(skipped).toEqual([]);

    const { boxes } = buildCanonicalBoxes(model);
    expect(boxes.length).toBe(elements.length);
    const withSection = boxes.filter((b) => Boolean(b.section));
    expect(withSection.length).toBeGreaterThan(0);
  });
});
