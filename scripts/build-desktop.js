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
  const prepended = [toolchainBin, cargoBin].filter((p) => fs.existsSync(p));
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

const result = spawnSync(process.execPath, [tauriBin, mode, ...extraArgs], {
  stdio: 'inherit',
  env,
});

if (result.error) {
  console.error(`[desktop] failed to start Tauri CLI: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
