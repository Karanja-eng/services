import {
  DISCIPLINES,
  RESOURCE_TYPES,
  STARTER_RESOURCES,
  mergeBackendGenerators,
} from '../libraryCatalogue';
import {
  loadSavedIds,
  toggleSavedId,
  loadRecentEntries,
  recordRecentResource,
  writeWorkspaceHandoff,
  readWorkspaceHandoff,
} from '../libraryStorage';

describe('Engineering Resource Library Catalogue & Storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('starter manifest covers multiple disciplines and resource types with valid routes', () => {
    const disciplines = new Set(STARTER_RESOURCES.map((r) => r.discipline));
    const types = new Set(STARTER_RESOURCES.map((r) => r.resourceType));

    expect(disciplines.size).toBeGreaterThanOrEqual(6);
    expect(types.size).toBe(5);
    expect(DISCIPLINES.length).toBeGreaterThanOrEqual(8);
    expect(RESOURCE_TYPES.length).toBe(6);

    for (const r of STARTER_RESOURCES) {
      expect(r.id).toBeTruthy();
      expect(r.route.startsWith('/')).toBe(true);
      expect(r.destinationLabel).toBeTruthy();
    }
  });

  test('mergeBackendGenerators updates starter metadata without duplicating entries', () => {
    const merged = mergeBackendGenerators(STARTER_RESOURCES, [
      { key: 'beam', label: 'Backend RC Beam', description: 'Updated desc', parameters: [] },
      { key: 'custom_truss', label: 'Custom Truss', description: 'New gen', parameters: [] },
    ]);

    const beams = merged.filter((r) => r.generatorKey === 'beam');
    expect(beams).toHaveLength(1);
    expect(beams[0].name).toBe('Backend RC Beam');
    expect(beams[0].backendSynced).toBe(true);
    expect(merged.some((r) => r.generatorKey === 'custom_truss')).toBe(true);
  });

  test('saved, recent, and workspace handoff persist in localStorage', () => {
    expect(loadSavedIds()).toEqual([]);
    toggleSavedId('beam');
    expect(loadSavedIds()).toEqual(['beam']);
    toggleSavedId('beam');
    expect(loadSavedIds()).toEqual([]);

    recordRecentResource('qs-boq-package', { currency: 'KES' });
    const recent = loadRecentEntries();
    expect(recent).toHaveLength(1);
    expect(recent[0].id).toBe('qs-boq-package');

    const boq = STARTER_RESOURCES.find((r) => r.id === 'qs-boq-package');
    writeWorkspaceHandoff(boq, { currency: 'KES' });
    const handoff = readWorkspaceHandoff();
    expect(handoff.route).toBe('/quantity/manual/boq');
    expect(handoff.config.currency).toBe('KES');
  });
});
