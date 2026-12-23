import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

console.log('[User VS Agent] Launching desktop window...');
const child = spawn(String(electronPath), ['.'], {
  cwd: rootDir,
  stdio: 'inherit',
  env,
});

child.on('error', (err) => {
  console.error('[User VS Agent] Failed to launch Electron:', err);
  process.exit(1);
});

child.on('exit', (code) => {
  console.log(`[User VS Agent] Window closed (exit code ${code ?? 0}).`);
  process.exit(code ?? 0);
});
