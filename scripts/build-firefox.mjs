#!/usr/bin/env node
/**
 * build-firefox.mjs — assemble a Firefox-loadable copy of the extension in
 * dist/firefox/ (no dependencies, plain Node fs).
 *
 * Why a separate manifest is needed:
 *   - Manifest V3 supports only `background.service_worker` in Chromium;
 *     adding `background.scripts` makes Chrome refuse the extension with
 *     "'background.scripts' requires manifest version of 2 or lower".
 *   - Firefox does not support `background.service_worker`; its MV3 event page
 *     is declared as `background.scripts` (+ `"type": "module"`).
 *
 * So `manifest.json` stays Chromium-valid and this script swaps the background
 * key for the Firefox shape while copying the same files into dist/firefox/.
 * Load `dist/firefox/manifest.json` from about:debugging, or run:
 *   web-ext run --source-dir dist/firefox
 *
 * Also imported by scripts/package.mjs.
 *
 * Usage: node scripts/build-firefox.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist', 'firefox');
const COPY = ['src', 'img', 'README.md', 'README.DEV.md'];

/**
 * Build dist/firefox/ with the Firefox background declaration.
 * @returns {{ outDir: string, manifest: Object }}
 */
export function buildFirefox() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const worker = manifest.background?.service_worker;
  if (!worker) {
    throw new Error('manifest.json: background.service_worker is missing');
  }

  // Firefox MV3 background event page (module script; Firefox 112+).
  manifest.background = {
    scripts: [worker],
    type: manifest.background.type ?? 'module',
  };

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const entry of COPY) {
    fs.cpSync(path.join(ROOT, entry), path.join(OUT, entry), { recursive: true });
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  return { outDir: OUT, manifest };
}

// Run as CLI only when invoked directly (not when imported by package.mjs).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outDir } = buildFirefox();
  console.log(
    `Firefox build written to ${path.relative(ROOT, outDir)} — load ${path.join('dist', 'firefox', 'manifest.json')}`,
  );
}
