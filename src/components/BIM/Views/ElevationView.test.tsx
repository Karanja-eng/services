import { test, expect } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ElevationTitleBlock } from './ElevationTitleBlock';
import { layerName, openingLabels, storeyDimensions } from './elevationDrawing';

test('title block has project name and NORTH ELEVATION 1:100', () => {
  const html = renderToStaticMarkup(
    <ElevationTitleBlock projectName="Kilimani Maisonette" directionDeg={0} scale={100} />);
  expect(html).toMatch(/Kilimani Maisonette/);
  expect(html).toMatch(/NORTH ELEVATION 1:100/);
});

test('layer names match the backend', () => {
  expect(layerName(0)).toBe('ELEVATION_NORTH');
  expect(layerName(-90)).toBe('ELEVATION_WEST');
  expect(layerName(22.5)).toBe('ELEVATION_22_5');
});

test('storey chain dimensions measure floor to floor', () => {
  const out = storeyDimensions(
    [{ y_mm: 3000, label: 'b' }, { y_mm: 0, label: 'a' }, { y_mm: 4500, label: 'c' }], 'L');
  expect(out.flatMap((e) => (e.type === 'TEXT' ? [e.text] : []))).toEqual(['3000', '1500']);
});

test('opening labels carry size, sill and head', () => {
  const out = openingLabels([{ id: 'w', kind: 'window', width_mm: 1200, height_mm: 1200,
    sill_mm: 900, head_mm: 2100, x0_mm: 0, x1_mm: 1200, y0_mm: 900, y1_mm: 2100 }], 'L');
  expect(out.map((e) => (e.type === 'TEXT' ? e.text : ''))).toEqual(
    ['W 1200 x 1200', 'SILL 900 / HEAD 2100']);
});
