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
]);

// Pending R-A migration allowlist (to be burned down to 0 in Checkpoints C5, C6, C8).
// BIM/IFC duplicate canvases are ALREADY retired and NOT in this allowlist.
const PENDING_MIGRATION_ALLOWLIST = new Set([
  'src/components/Drawing_Components/Columns_Beams/Column3d.jsx',
  'src/components/Drawing_Components/Columns_Beams/Scene3D.jsx',
  'src/components/Drawing_Components/Materials/App.jsx',
  'src/components/Drawing_Components/Materials/lighting/LightingSystem.jsx',
  'src/components/Drawing_Components/Materials/rendering/RenderingEngine.jsx',
  'src/components/Drawing_Components/Roads/Fence3D.jsx',
  'src/components/Drawing_Components/Roads/Terrain3D.jsx',
  'src/components/Drawing_Components/Roads/Viewport3D.jsx',
  'src/components/Drawing_Components/Roads/useRoadTool.js',
  'src/components/Drawing_Components/roof-structure/src/components/3d/RoofTruss3D.jsx',
  'src/components/Drawing_Components/roof-structure/src/components/RoofStructureApp.jsx',
  'src/components/Drawing_Components/slabs/Slab3D.jsx',
  'src/components/Drawings/visualise_component.jsx',
  'src/components/ReinforcedConcrete/Beams/Eurocode_beam.jsx',
  'src/components/ReinforcedConcrete/Beams/RCBeamDesigner.jsx',
  'src/components/ReinforcedConcrete/FramedandTall/Frame3D.jsx',
  'src/components/ReinforcedConcrete/FramedandTall/Multi_storey_structure.jsx',
  'src/components/ReinforcedConcrete/Rwall/Retaining_Three.jsx',
  'src/components/Soil_mechanics/soil_mechanics.jsx',
  'src/components/SteelDesign/AdvancedSteelDesignResults.jsx',
  'src/components/SteelDesign/SteelBIM.jsx',
  'src/components/SteelDesign/Steelsystemrenderer.jsx',
  'src/components/Surveying/Contouring/Contouring_terrain.jsx',
  'src/components/Surveying/Hydrographic/Bathymetry3D.jsx',
  'src/components/Surveying/Road_Railway/Road_visualisation.jsx',
  'src/components/Surveying/Setting_&_construction/Alignment3D.jsx',
  'src/components/electrical/components/3D/Electrical3DView.jsx',
  'src/components/interop/Structure3DView.jsx',
  'src/components/plumbing/components/3D/Plumbing3DView.jsx',
  'src/components/takeoff2/Door_Window/Doors&Window.jsx',
  'src/components/takeoff2/Internal_Finishes/internal_finishes.jsx',
  'src/components/takeoff2/Stairs/3DViewer.jsx',
  'src/components/takeoff2/Superstructure/Superstructure_takeoff.jsx',
  'src/components/takeoff2/Superstructure/main.jsx',
  'src/components/takeoff2/septik/ThreeD.jsx',
]);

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
