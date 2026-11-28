import {
  isDwgFile,
  DwgConverterUnavailableError,
  assertDwgConverterAvailable,
  LIBREDWG_WORKER_URL,
} from '../compat/dwgConverter';

describe('dwgConverter (MLightCAD LibreDWG integration)', () => {
  test('isDwgFile detects .dwg case-insensitively and rejects non-dwg', () => {
    expect(isDwgFile('plan.dwg')).toBe(true);
    expect(isDwgFile('SITE_PLAN.DWG')).toBe(true);
    expect(isDwgFile('C:\\cad\\floor.Dwg')).toBe(true);
    expect(isDwgFile('plan.dxf')).toBe(false);
    expect(isDwgFile('backup.dwg.bak')).toBe(false);
    expect(isDwgFile('')).toBe(false);
    expect(isDwgFile(null)).toBe(false);
  });

  test('LIBREDWG_WORKER_URL points to cad-workers/libredwg-parser-worker.js', () => {
    expect(LIBREDWG_WORKER_URL).toContain('/cad-workers/libredwg-parser-worker.js');
  });

  test('assertDwgConverterAvailable throws DwgConverterUnavailableError when unregistered', () => {
    expect(() => assertDwgConverterAvailable()).toThrow(DwgConverterUnavailableError);
  });
});
