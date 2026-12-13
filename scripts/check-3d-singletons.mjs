#!/usr/bin/env node
/**
 * CI Guard (§8 #1): Enforce single WebGLRenderer / single BIM contract / single geometry kernel.
 *
 * Fails if:
 *  1. <Canvas, new WebGLRenderer, WebGLRenderer(, new OBC.SimpleRenderer, or @react-three/fiber
 *     appears outside ViewportHost / ThatOpenSingleton (and pending R-A migration allowlist unless --strict).
 *  2. A second bim-contract.ts or duplicate geometry kernel (geom-core/geom-poly/geom-mesh) exists in src/.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');
const STRICT = process.argv.includes('--strict');

const ALLOWED_SINGLETON_HOSTS = new Set([
  'src/lib/ThatOpenSingleton.ts',
  'src/bim/ViewportHost.ts',
  'src/bim/engine/scene-manager.ts',
  'src/components/Surveying/Site/SiteMapSurface.jsx',
]);

// Pending R-A migration allowlist — burned down to 0 in Checkpoint C8.
const PENDING_MIGRATION_ALLOWLIST = new Set([]);

const PATTERNS = [
  { name: 'R3F <Canvas>', re: /<Canvas\b/ },
  { name: '@react-three/fiber', re: /@react-three\/fiber/ },
  { name: 'WebGLRenderer', re: /new\s+(?:THREE\.)?WebGLRenderer|WebGLRenderer\(/ },
  { name: 'OBC.SimpleRenderer', re: /new\s+OBC\.SimpleRenderer/ },
];

const violations = [];
const contracts = [];
const kernels = [];

function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__tests__' || rel.includes('New folder')) continue;
      walk(full);
      continue;
    }
    if (!/\.(js|jsx|ts|tsx)$/.test(ent.name) || /\.test\./.test(ent.name)) continue;

    if (ent.name === 'bim-contract.ts') contracts.push(rel);
    if (/^geom-(core|poly|mesh)\.ts$/.test(ent.name)) kernels.push(rel);

    if (ALLOWED_SINGLETON_HOSTS.has(rel)) continue;
    if (!STRICT && PENDING_MIGRATION_ALLOWLIST.has(rel)) continue;

    let txt = '';
    try {
      txt = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    for (const p of PATTERNS) {
      if (p.re.test(txt)) {
        violations.push({ file: rel, rule: p.name });
      }
    }
  }
}

walk(SRC);

let failed = false;
if (contracts.length !== 1 || contracts[0] !== 'src/bim/engine/bim-contract.ts') {
  console.error('ERROR: Expected exactly 1 bim-contract.ts at src/bim/engine/bim-contract.ts, found:', contracts);
  failed = true;
}
if (kernels.length !== 3) {
  console.error('ERROR: Expected exactly 3 geometry kernel files (geom-core, geom-poly, geom-mesh), found:', kernels);
  failed = true;
}
if (violations.length > 0) {
  console.error(`ERROR: Found ${violations.length} forbidden 3D canvas/renderer violation(s):`);
  for (const v of violations) console.error(`  - ${v.file} [${v.rule}]`);
  failed = true;
}

if (failed) process.exit(1);
console.log(
  `check-3d-singletons OK (strict=${STRICT}, pending_migration=${STRICT ? 0 : PENDING_MIGRATION_ALLOWLIST.size})`,
);
