import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import esbuild from 'esbuild';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function start() {
  const viteServer = await createServer({
    configFile: path.join(rootDir, 'vite.config.ts'),
  });
  await viteServer.listen();
  const address = viteServer.httpServer.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const devUrl = `http://127.0.0.1:${port}`;
  console.log(`[User VS Agent] Vite dev server running at ${devUrl}`);

  const commonEsbuild = {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    sourcemap: true,
  };

  let electronProcess = null;

  const launchElectron = () => {
    if (electronProcess) {
      electronProcess.removeAllListeners('close');
      electronProcess.kill();
    }
    const env = { ...process.env, VITE_DEV_SERVER_URL: devUrl };
    delete env.ELECTRON_RUN_AS_NODE;
    electronProcess = spawn(String(electronPath), ['.'], {
      cwd: rootDir,
      stdio: 'inherit',
      env,
    });
    electronProcess.on('close', () => {
      viteServer.close();
      process.exit(0);
    });
  };

  const mainCtx = await esbuild.context({
    ...commonEsbuild,
    entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'main.cjs'),
  });

  const preloadCtx = await esbuild.context({
    ...commonEsbuild,
    entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'preload.cjs'),
  });

  await Promise.all([mainCtx.rebuild(), preloadCtx.rebuild()]);
  await Promise.all([mainCtx.watch(), preloadCtx.watch()]);

  launchElectron();

  const cleanup = async () => {
    await mainCtx.dispose();
    await preloadCtx.dispose();
    await viteServer.close();
    if (electronProcess) electronProcess.kill();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
