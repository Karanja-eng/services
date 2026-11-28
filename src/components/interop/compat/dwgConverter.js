// src/components/interop/compat/dwgConverter.js
//
// LibreDWG WASM DWG converter registration for @mlightcad/cad-simple-viewer.
// Replicated from siteflow-mobile's working MLightCAD LibreDWG integration.
//
// Integration contract
// --------------------
// 1. Call `registerLibreDwgConverter(LIBREDWG_WORKER_URL)` before `AcApDocManager.createInstance()`.
// 2. `libredwg-parser-worker.js` and `libredwg-web.wasm` are copied into `public/cad-workers/`
//    by `scripts/copy-cad-bim-assets.js`.
// 3. Once registered, `AcApDocManager.openDocument(fileName, buffer)` for `.dwg` files
//    routes through `AcDbDatabaseConverterManager` automatically.

const PUBLIC_URL = (typeof process !== 'undefined' && process.env && process.env.PUBLIC_URL) || '';

export const LIBREDWG_WORKER_URL = `${PUBLIC_URL}/cad-workers/libredwg-parser-worker.js`;

/** True when the LibreDWG WASM converter has been successfully registered. */
export let isDwgConverterRegistered = false;

export class DwgConverterUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DwgConverterUnavailableError';
  }
}

/**
 * Register the LibreDWG WASM DWG converter with @mlightcad/data-model's
 * converter manager so that `AcApDocManager.openDocument()` can open `.dwg` files.
 */
export async function registerLibreDwgConverter(workerUrl = LIBREDWG_WORKER_URL) {
  let AcDbLibreDwgConverter;
  let AcDbDatabaseConverterManager;
  let AcDbFileType;
  try {
    const [converterModule, dataModelModule] = await Promise.all([
      import('@mlightcad/libredwg-converter'),
      import('@mlightcad/data-model'),
    ]);
    AcDbLibreDwgConverter = converterModule.AcDbLibreDwgConverter;
    AcDbDatabaseConverterManager = dataModelModule.AcDbDatabaseConverterManager;
    AcDbFileType = dataModelModule.AcDbFileType;
  } catch (err) {
    throw new DwgConverterUnavailableError(
      `LibreDWG converter package is not installed or could not be loaded: ${err.message}. ` +
        'Install @mlightcad/libredwg-converter@^3.15.5 and run scripts/copy-cad-bim-assets.js.'
    );
  }

  const resolvedWorkerUrl = (() => {
    try {
      const base =
        (typeof document !== 'undefined' && document.baseURI) ||
        (typeof window !== 'undefined' && window.location.href) ||
        '';
      return base ? new URL(workerUrl, base).href : workerUrl;
    } catch {
      return workerUrl;
    }
  })();

  const converter = new AcDbLibreDwgConverter({
    convertByEntityType: false,
    useWorker: true,
    parserWorkerUrl: resolvedWorkerUrl,
  });

  AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, converter);
  isDwgConverterRegistered = true;

  return converter;
}

/** Returns true when the filename has a .dwg extension (case-insensitive). */
export function isDwgFile(fileName) {
  return typeof fileName === 'string' && /\.dwg$/i.test(fileName);
}

/**
 * Assert that the DWG converter is registered before attempting to open a DWG file.
 */
export function assertDwgConverterAvailable() {
  if (!isDwgConverterRegistered) {
    throw new DwgConverterUnavailableError(
      'DWG conversion is unavailable: registerLibreDwgConverter() has not been called ' +
        'or the LibreDWG WASM worker could not be loaded.'
    );
  }
}
