import {
  STEEL_TEMPLATE_CATALOGUE,
  generateSteelTemplateElements,
  SECTIONS,
} from '../steelAdapter';

describe('steelAdapter (SteelBIM -> Structure Builder canonical model)', () => {
  test('generates canonical Z-up elements for all steel templates', () => {
    expect(STEEL_TEMPLATE_CATALOGUE.length).toBeGreaterThanOrEqual(5);

    for (const tpl of STEEL_TEMPLATE_CATALOGUE) {
      const { elements, connections } = generateSteelTemplateElements(tpl.id);
      expect(elements.length).toBeGreaterThan(5);
      expect(Array.isArray(connections)).toBe(true);

      for (const el of elements) {
        expect(['column', 'beam']).toContain(el.type);
        expect(el.properties.section).toBeTruthy();
        expect(SECTIONS[el.properties.section]).toBeDefined();
        expect(el.properties.material).toBe('S355');
        if (el.type === 'column') {
          expect(el.position.z).toBeGreaterThanOrEqual(0);
          expect(el.properties.height).toBeGreaterThan(0);
        } else {
          expect(el.position.start).toBeDefined();
          expect(el.position.end).toBeDefined();
        }
      }
    }
  });
});
