import { app, BrowserWindow, dialog, ipcMain, Menu, screen } from 'electron';
import path from 'node:path';
import {
  getGitCommitDiff,
  getGitCommitFiles,
  getGitDiff,
  getGitLog,
  getGitStatus,
  getRepoInfo,
  readRepoFile,
  readRepoFileAtCommit,
  readTree,
  scanMermaidFiles,
} from './repoService';

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): BrowserWindow {
  Menu.setApplicationMenu(null);

  const { width: workW, height: workH } = screen.getPrimaryDisplay().workAreaSize;
  const initialWidth = Math.min(1380, Math.max(680, Math.round(workW * 0.86)));
  const initialHeight = Math.min(880, Math.max(520, Math.round(workH * 0.88)));

  const win = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 360,
    minHeight: 320,
    title: 'User VS Agent',
    frame: false,
    backgroundColor: '#1e1e1e',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('maximize', () => {
    win.webContents.send('window:maximized-changed', true);
  });
  win.on('unmaximize', () => {
    win.webContents.send('window:maximized-changed', false);
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return win;
}

function registerReadOnlyIpc(): void {
  // Strictly READ-ONLY repository IPC handlers — zero file write/delete/mutate IPC exists.
  ipcMain.handle('repo:selectFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Repository Folder (Read-Only)',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return getRepoInfo(result.filePaths[0]);
  });

  ipcMain.handle('repo:openFolder', async (_event, folderPath: string) => {
    if (typeof folderPath !== 'string' || !folderPath.trim()) return null;
    return getRepoInfo(folderPath);
  });

  ipcMain.handle('repo:readTree', async (_event, repoRoot: string) => {
    return readTree(repoRoot);
  });

  ipcMain.handle('repo:readFile', async (_event, repoRoot: string, relPath: string) => {
    return readRepoFile(repoRoot, relPath);
  });

  ipcMain.handle(
    'repo:readFileAtCommit',
    async (_event, repoRoot: string, commitHash: string, relPath: string) => {
      return readRepoFileAtCommit(repoRoot, commitHash, relPath);
    },
  );

  ipcMain.handle('repo:scanMermaidFiles', async (_event, repoRoot: string) => {
    return scanMermaidFiles(repoRoot);
  });

  ipcMain.handle('repo:gitStatus', async (_event, repoRoot: string) => {
    return getGitStatus(repoRoot);
  });

  ipcMain.handle(
    'repo:gitDiff',
    async (_event, repoRoot: string, relPath: string, mode?: 'working' | 'staged' | 'head') => {
      return getGitDiff(repoRoot, relPath, mode);
    },
  );

  ipcMain.handle('repo:gitLog', async (_event, repoRoot: string, limit?: number) => {
    return getGitLog(repoRoot, limit);
  });

  ipcMain.handle('repo:gitCommitFiles', async (_event, repoRoot: string, commitHash: string) => {
    return getGitCommitFiles(repoRoot, commitHash);
  });

  ipcMain.handle(
    'repo:gitCommitDiff',
    async (_event, repoRoot: string, commitHash: string, relPath: string) => {
      return getGitCommitDiff(repoRoot, commitHash, relPath);
    },
  );

  // Window frame controls
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:isMaximized', () => {
    return mainWindow ? mainWindow.isMaximized() : false;
  });
}

app.setName('User VS Agent');

app.whenReady().then(() => {
  registerReadOnlyIpc();
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
