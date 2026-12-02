# Fundi Studio — Fix Android Webpack `node:module` Resolution Failure

**Date:** 2026-11-30  
**Branch:** `feature/cad-bim-ifc-integration`  
**Rollback Point:** Pre-edit `src/solid/ocKernel.mjs` (backup `src/solid/ocKernel.mjs.pre-node-split.bak`), `src/solid/ocKernel.node.mjs`, `scripts/fix-three-exports.js`.

## 1. Root Cause & Exact Import Chain

`npm run build` / `npm run build:android` failed with:
`Module build failed: UnhandledSchemeError: Reading from "node:module" is not handled by plugins (Unhandled scheme).`

Two architectural issues were identified:
1. **Primary culprit in Webpack 5 graph:**
   - `src/components/interop/CadDxfViewer.jsx` -> `src/components/interop/compat/dwgConverter.js` -> `import('@mlightcad/libredwg-converter')`
   - `@mlightcad/libredwg-converter/lib/AcDbLibreDwgConverterUtil.js` -> `import { Dwg_File_Type, LibreDwg } from '@mlightcad/libredwg-web'`
   - `@mlightcad/libredwg-web/dist/libredwg-web.js` -> `import createModule from "../wasm/libredwg-web.js"`
   - `@mlightcad/libredwg-web/wasm/libredwg-web.js` contains Emscripten's Node branch:
     `if(ENVIRONMENT_IS_NODE){const{createRequire}=await import("node:module");...}`
   - Because `import("node:module")` lacked `/* webpackIgnore: true */`, Webpack 5 attempted to resolve the `node:` URI scheme and failed.
2. **Incomplete browser/Node split in `src/solid/ocKernel.mjs`:**
   - `src/solid/ocKernel.mjs` still contained a runtime `if (isNode)` branch importing `./ocKernel.node.mjs`.

## 2. Architectural Correction
1. Separated `src/solid/ocKernel.mjs` (pure browser/WebView OpenCascade loader, zero Node branches or imports) from `src/solid/ocKernel.node.mjs` (explicit Node entry point exporting `loadNodeKernel`, `loadKernel`, and `Kernel`).
2. Updated `scripts/solid/septic-step.mjs` to import `{ Kernel, loadKernel }` from `../../src/solid/ocKernel.node.mjs`.
3. Extended `scripts/fix-three-exports.js` (runs on `postinstall`) to idempotently annotate `import("node:module")` in `@mlightcad/libredwg-web/wasm/libredwg-web.js` with `/* webpackIgnore: true */`.
4. Added `scripts/verify/check-no-node-builtins.mjs` to fail builds/CI if any browser module imports `node:*` or `*.node.mjs` or if `libredwg-web` has an unignored `node:*` import.

## 3. Verification Results (2026-11-30)
- `node scripts/fix-three-exports.js`: applied `@mlightcad/libredwg-web: annotated import("node:module") with webpackIgnore` + relative imports repair.
- `npm run verify:browser-env`: `[verify:browser-env] OK — zero forbidden node: or *.node.mjs imports in browser graph.`
- `ocKernel.node.mjs` Node test: `OpenCascade Node Kernel OK: true true ops: 2` / `OC_NODE_OK true 1`.
- `npm run build:android`: **SUCCEEDED** (exit code 0, `build\static\js\main.4c94046b.js`, including Phase 13, 14, and 15 changes).
- `npx cap sync android`: **SUCCEEDED** (`Sync finished in 19.42s`, copied assets to `android\app\src\main\assets\public`).

## 4. Remaining Risks / Unverified Items
- Physical Android device / emulator deployment (`gradlew assembleDebug` / `cap run android`) was not executed in this session.
- Live browser / Android WebView UI testing (screenshots at 360px/390px/412px/desktop, MLightCAD rendering, and hardware back button) has not been executed in this session.
- `DevelopmentModelProvider` Scenarios 1–6 were compiled into the Webpack bundle without errors, but have not yet been executed end-to-end in a live browser/Jest runner.
