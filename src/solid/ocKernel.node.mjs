import { Kernel } from './ocKernel.mjs';

export { Kernel };

const DIST = 'node_modules/opencascade.js/dist';

export async function loadNodeKernel(options = {}) {
    const fs = await import(/* webpackIgnore: true */ 'node:fs');
    const path = await import(/* webpackIgnore: true */ 'node:path');
    const { createRequire } = await import(/* webpackIgnore: true */ 'node:module');
    const { fileURLToPath } = await import(/* webpackIgnore: true */ 'node:url');

    // Resolve relative to this file so the caller's cwd does not matter. fileURLToPath
    // is required: import.meta.url percent-encodes spaces ("Java%20script").
    const here = path.dirname(fileURLToPath(import.meta.url));
    const distDir = path.resolve(here, '..', '..', ...DIST.split('/'));
    const glueSource = path.join(distDir, 'opencascade.wasm.js');
    const wasmPath = path.join(distDir, 'opencascade.wasm.wasm');

    const cacheDir = path.resolve(here, '..', '..', '.test-artifacts', 'oc');
    fs.mkdirSync(cacheDir, { recursive: true });
    const cjsPath = path.join(cacheDir, 'opencascade.kernel.cjs');
    if (!fs.existsSync(cjsPath)) {
      const source = fs.readFileSync(glueSource, 'utf8');
      if (!source.includes('export default opencascade;')) {
        throw new Error(
          `unexpected opencascade.js glue format in ${glueSource}: the CJS shim needs ` +
            'the `export default opencascade;` tail. Re-check the package version.',
        );
      }
      fs.writeFileSync(
        cjsPath,
        source.replace('export default opencascade;', 'module.exports = opencascade;'),
        'utf8',
      );
    }
    const factory = createRequire(import.meta.url)(cjsPath);
    return factory({
      wasmBinary: options.wasmBinary ?? fs.readFileSync(wasmPath),
      print: options.print ?? (() => {}),
      printErr: options.printErr ?? (() => {}),
    });
}

export const loadKernel = loadNodeKernel;
export default loadNodeKernel;