import React from 'react';
import { render, screen } from '@testing-library/react';
import Structure3DView from '../Structure3DView';

jest.mock('@react-three/fiber', () => {
  const React = require('react');
  return {
    Canvas: ({ children }) => React.createElement('div', { 'data-testid': 'r3f-canvas' }, children),
    useThree: () => ({
      camera: {
        up: { set: jest.fn() },
        position: { set: jest.fn() },
        lookAt: jest.fn(),
        updateProjectionMatrix: jest.fn(),
      },
      controls: { target: { set: jest.fn() }, update: jest.fn() },
    }),
  };
});

jest.mock('@react-three/drei', () => {
  const React = require('react');
  return {
    Line: ({ color, points }) =>
      React.createElement('div', {
        'data-testid': 'drei-line',
        'data-color': color,
        'data-points': JSON.stringify(points || []),
      }),
    OrbitControls: () => React.createElement('div', { 'data-testid': 'orbit-controls' }),
    Html: ({ children }) => React.createElement('div', { 'data-testid': 'drei-html' }, children),
    Text: ({ children }) => React.createElement('div', { 'data-testid': 'drei-text' }, children),
  };
});

const SAMPLE_MODEL = {
  nodes: [
    { id: 'N1', x: 0, y: 0, z: 0 },
    { id: 'N2', x: 6, y: 0, z: 0 },
  ],
  members: [
    { id: 'B1', type: 'beam', startNodeId: 'N1', endNodeId: 'N2', ifcClass: 'IfcBeam' },
  ],
  generatorElements: [
    {
      id: 'B1',
      ifc_class: 'IfcBeam',
      dimensions: { length_x: 6, width_y: 0.3, height_z: 0.5 },
      placement: { x: 3, y: 0, z: 3.5 },
    },
  ],
};

const VALID_ANALYSIS_2D = {
  schema: 'fundi.analysis.results/1',
  dimensionality: 2,
  units: { length: 'm', force: 'N', moment: 'N*m', stress: 'Pa', angle: 'rad' },
  sign_convention: 'beam_local',
  cases: [
    {
      case_id: 'LC1',
      nodes: {
        N1: { x: 0, y: 0, dx: 0, dy: 0, rz: 0 },
        N2: { x: 6, y: 0, dx: 0.001, dy: -0.02, rz: -0.003 },
      },
      members: {
        B1: {
          startNodeId: 'N1',
          endNodeId: 'N2',
          forces: { axial: 0, shearStart: 15000, shearEnd: -15000, momentStart: 0, momentEnd: 22500 },
        },
      },
      reactions: { N1: { fx: 0, fy: 15000, mz: 0 } },
    },
  ],
};

describe('Structure3DView', () => {
  test('1. renders without props without throwing and shows empty state text', () => {
    render(<Structure3DView />);
    expect(screen.getByTestId('r3f-canvas')).toBeTruthy();
    expect(screen.getByText('No structural model loaded')).toBeTruthy();
  });

  test('2. renders with elements only and no analysis (shows geometry, no force diagrams)', () => {
    render(<Structure3DView model={SAMPLE_MODEL} />);
    expect(screen.getByTestId('r3f-canvas')).toBeTruthy();
    expect(screen.queryByText('No structural model loaded')).toBeNull();
    expect(screen.queryAllByTestId('drei-line')).toHaveLength(0);
  });

  test('3. renders with elements + analysis missing sign_convention without throwing', () => {
    const { sign_convention, ...withoutSign } = VALID_ANALYSIS_2D;
    void sign_convention;
    expect(() =>
      render(<Structure3DView model={SAMPLE_MODEL} analysis={withoutSign} />)
    ).not.toThrow();
    expect(screen.getByTestId('r3f-canvas')).toBeTruthy();
  });

  test('4. renders with full valid analysis and displays deformed shape lines', () => {
    render(<Structure3DView model={SAMPLE_MODEL} analysis={VALID_ANALYSIS_2D} />);
    const lines = screen.getAllByTestId('drei-line');
    expect(lines.length).toBeGreaterThan(0);
    const deformedLines = lines.filter((el) => el.getAttribute('data-color') === '#ffb136');
    expect(deformedLines.length).toBeGreaterThan(0);
  });

  test('5. renders steel elements alongside RC elements', () => {
    const steelElements = [
      {
        id: 'SB1',
        type: 'beam',
        material: 'steel',
        position: { start: { x: 0, y: 0, z: 4 }, end: { x: 6, y: 0, z: 4 } },
        properties: { width: 0.146, depth: 0.254, material: 'S355', section: 'UB 254x146x37' },
      },
    ];
    render(<Structure3DView model={SAMPLE_MODEL} structuralElements={steelElements} />);
    expect(screen.getByText('2')).toBeTruthy();
  });
});
