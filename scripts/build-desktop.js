#!/usr/bin/env node
/**
 * Windows Desktop (Tauri + WebView2) build & dev wrapper.
 *
 * Ensures Rust toolchain paths, direct rustc.exe, and a space-free
 * CARGO_TARGET_DIR are configured cleanly on Windows before invoking Tauri CLI.
 */

'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mode = process.argv[2] || 'build';
const extraArgs = process.argv.slice(3);

const home = os.homedir();
const toolchainBin = path.join(
  home,
  '.rustup',
  'toolchains',
  'stable-x86_64-pc-windows-msvc',
  'bin'
);
const cargoBin = path.join(home, '.cargo', 'bin');

const env = { ...process.env };
if (process.platform === 'win32') {
  const nodeBin = path.dirname(process.execPath);
  const prepended = [nodeBin, toolchainBin, cargoBin].filter((p) => p && fs.existsSync(p));
  if (prepended.length > 0) {
    env.PATH = `${prepended.join(path.delimiter)}${path.delimiter}${env.PATH || ''}`;
  }
  const directRustc = path.join(toolchainBin, 'rustc.exe');
  if (!env.RUSTC && fs.existsSync(directRustc)) {
    env.RUSTC = directRustc;
  }
  if (!env.CARGO_TARGET_DIR) {
    env.CARGO_TARGET_DIR = path.join(home, '.fundi-tauri-target');
  }
}

const tauriBin = require.resolve('@tauri-apps/cli/tauri.js', {
  paths: [path.resolve(__dirname, '..')],
});

function stageBackendResources() {
  const repoRoot = path.resolve(__dirname, '..');
  const sourceRoot = path.join(repoRoot, 'src', 'Backend');
  const destinationRoot = path.join(repoRoot, 'src-tauri', 'target', 'backend-resources', 'Backend');
  const excludedDirectories = new Set(['.git', '.pytest_cache', '__pycache__', 'tests', 'cad-intelligence-frontend']);
  const excludedFiles = new Set(['fundi_studio.db', 'soil_mechanics.db', 'bim_markup.db']);

  if (!fs.existsSync(path.join(sourceRoot, 'main.py'))) {
    throw new Error(`Backend entry point not found: ${path.join(sourceRoot, 'main.py')}`);
  }
  fs.rmSync(destinationRoot, { recursive: true, force: true });

  function copyDirectory(source, destination) {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isDirectory() && excludedDirectories.has(entry.name)) continue;
      if (entry.isFile() && (
        excludedFiles.has(entry.name) ||
        entry.name.endsWith('.pyc') ||
        entry.name.endsWith('.pyo') ||
        entry.name.endsWith('.log')
      )) continue;

      const sourcePath = path.join(source, entry.name);
      const destinationPath = path.join(destination, entry.name);
      if (entry.isDirectory()) copyDirectory(sourcePath, destinationPath);
      else if (entry.isFile()) fs.copyFileSync(sourcePath, destinationPath);
    }
  }

  copyDirectory(sourceRoot, destinationRoot);
  console.log(`[desktop] Staged backend resources at ${destinationRoot}`);
}

if (mode === 'build') {
  try {
    stageBackendResources();
  } catch (error) {
    console.error(`[desktop] ${error.message}`);
    process.exit(1);
  }
}

const result = spawnSync(process.execPath, [tauriBin, mode, ...extraArgs], {
  stdio: 'inherit',
  env,
});

if (result.error) {
  console.error(`[desktop] failed to start Tauri CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
