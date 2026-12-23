/**
 * Ensures Electron's Windows runtime binary is extracted into node_modules/electron/dist.
 * Works around an extract-zip compatibility quirk on Node.js v26+ by using native `tar -xf`
 * on the checksum-verified archive cached by @electron/get.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const electronDir = path.join(rootDir, 'node_modules', 'electron');
const distDir = path.join(electronDir, 'dist');
const exePath = path.join(distDir, 'electron.exe');

if (process.platform !== 'win32' || fs.existsSync(exePath)) {
  console.log('[ensure-electron] Electron runtime is ready:', exePath);
  process.exit(0);
}

const { version } = require(path.join(electronDir, 'package.json'));
const { downloadArtifact } = require('@electron/get');

console.log(`[ensure-electron] Downloading/locating electron v${version}...`);
const zipPath = await downloadArtifact({
  version,
  artifactName: 'electron',
  platform: 'win32',
  arch: process.arch,
});

fs.mkdirSync(distDir, { recursive: true });
execFileSync('tar', ['-xf', zipPath, '-C', distDir], { stdio: 'inherit' });
fs.writeFileSync(path.join(electronDir, 'path.txt'), 'electron.exe', 'utf8');
console.log('[ensure-electron] Extracted Electron runtime to:', exePath);
