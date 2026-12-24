#!/usr/bin/env node
/**
 * Permanent regression check: ensures no browser/Android bundle entry point
 * imports Node-only built-ins (`node:*`) or Node-only `.node.mjs` modules.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const EXCLUDED_DIRS = new Set(['Backend', 'node_modules', '__tests__', 'FundiStudio-template-library']);

const violations = [];

function scanSrc(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      scanSrc(path.join(dir, entry.name));
      continue;
    }
    if (!/\.(m?js|cjs|jsx|ts|tsx)$/.test(entry.name)) continue;
    if (entry.name.endsWith('.node.mjs') || entry.name.endsWith('.test.js')) continue;

    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(ROOT, fullPath);
    const normRel = relPath.replace(/\\/g, '/');
    if (
      normRel === 'src/qs/library/src/convert.ts' ||
      normRel === 'src/qs/library/src/library.ts' ||
      normRel.startsWith('src/qs/library/dist/') ||
      normRel.startsWith('src/qs/library/test/')
    ) {
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');

    const nodeBuiltinRe = /(?:from\s+['"]|import\s*\(\s*['"]|require\s*\(\s*['"])(node:[a-zA-Z0-9_-]+)['"]/g;
    for (const m of content.matchAll(nodeBuiltinRe)) {
      violations.push(`${relPath}: forbidden Node built-in import '${m[1]}'`);
    }

    const nodeEntryRe = /(?:from\s+['"]|import\s*\([^)]*['"]|require\s*\(\s*['"])([^'"]*\.node\.mjs)['"]/g;
    for (const m of content.matchAll(nodeEntryRe)) {
      violations.push(`${relPath}: browser module must not import Node-only entry '${m[1]}'`);
    }
  }
}

scanSrc(SRC_DIR);

// Check @mlightcad/libredwg-web wasm glue does not have unignored node:module import
const libreDwgGlue = path.join(ROOT, 'node_modules', '@mlightcad', 'libredwg-web', 'wasm', 'libredwg-web.js');
if (fs.existsSync(libreDwgGlue)) {
  const txt = fs.readFileSync(libreDwgGlue, 'utf8');
  if (txt.includes('import("node:module")') && !txt.includes('import(/* webpackIgnore: true */ "node:module")')) {
    violations.push(
      'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.js: unignored import("node:module"); run `node scripts/fix-three-exports.js`'
    );
  }
}

if (violations.length > 0) {
  console.error('[verify:browser-env] FAILED — Node-only imports detected in browser graph:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}

console.log('[verify:browser-env] OK — zero forbidden node: or *.node.mjs imports in browser graph.');
