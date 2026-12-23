#!/usr/bin/env node
/**
 * package.mjs — build release packages for both browsers.
 *
 * Produces (version taken from manifest.json):
 *   artifacts/betterpinterest-chrome-v<version>.zip    (Chrome/Edge, CWS upload, Load unpacked)
 *   artifacts/betterpinterest-firefox-v<version>.zip   (Firefox source for AMO / temporary add-on)
 *   dist/chrome/       unpacked Chromium build
 *   dist/firefox/      unpacked Firefox build (background.scripts)
 *
 * Optional AMO signing (done in CI via web-ext sign, not here): the signed
 * .xpi is the file Firefox users can install persistently.
 *
 * Zip creation uses platform tools (no npm dependencies):
 *   - Windows: `tar.exe -a` (bsdtar creates zip archives)
 *   - Linux/macOS: `zip`
 *
 * Usage:
 *   node scripts/package.mjs
 *   node scripts/package.mjs --tag <manifest-version-tag>   # verify tag matches manifest
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFirefox } from './build-firefox.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACTS = path.join(ROOT, 'artifacts');
const CHROME_DIR = path.join(DIST, 'chrome');
// Manifest.json first, then all runtime files. READMEs are included in the
// unpacked dirs; zips only need the extension payload.
const CHROME_COPY = ['manifest.json', 'src', 'img', 'README.md', 'README.DEV.md'];
const ZIP_ENTRIES = ['manifest.json', 'src', 'img'];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tag') args.tag = argv[++i];
  }
  return args;
}

function zipDirectory(dir, zipPath, entries) {
  fs.rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-c', '-f', zipPath, '-C', dir, ...entries]);
  } else {
    execFileSync('zip', ['-q', '-r', '-X', zipPath, ...entries], { cwd: dir });
  }
}

function buildChrome() {
  fs.rmSync(CHROME_DIR, { recursive: true, force: true });
  fs.mkdirSync(CHROME_DIR, { recursive: true });
  for (const entry of CHROME_COPY) {
    fs.cpSync(path.join(ROOT, entry), path.join(CHROME_DIR, entry), { recursive: true });
  }
  return CHROME_DIR;
}

const { tag } = parseArgs(process.argv.slice(2));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = manifest.version;

if (tag && tag.replace(/^v/, '') !== version) {
  console.error(
    `Tag mismatch: git tag is "${tag}" but manifest.json version is "${version}". ` +
      'Bump "version" in manifest.json before tagging.',
  );
  process.exit(1);
}

const firefox = buildFirefox();
const chromeDir = buildChrome();

fs.rmSync(ARTIFACTS, { recursive: true, force: true });
fs.mkdirSync(ARTIFACTS, { recursive: true });

const chromeZip = path.join(ARTIFACTS, `betterpinterest-chrome-v${version}.zip`);
const firefoxZip = path.join(ARTIFACTS, `betterpinterest-firefox-v${version}.zip`);
zipDirectory(chromeDir, chromeZip, ZIP_ENTRIES);
zipDirectory(firefox.outDir, firefoxZip, ZIP_ENTRIES);

console.log(`Packaged BetterPinterest v${version}:`);
console.log(`  ${path.relative(ROOT, chromeZip)}`);
console.log(`  ${path.relative(ROOT, firefoxZip)}`);
console.log(`  unpacked: ${path.relative(ROOT, chromeDir)}, ${path.relative(ROOT, firefox.outDir)}`);
