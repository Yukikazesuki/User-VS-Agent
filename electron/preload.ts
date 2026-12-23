import { contextBridge, ipcRenderer } from 'electron';
import type { UserVsAgentApi } from '../shared/types';

const api: UserVsAgentApi = {
  selectFolder: () => ipcRenderer.invoke('repo:selectFolder'),
  openFolder: (folderPath: string) => ipcRenderer.invoke('repo:openFolder', folderPath),
  readTree: (repoRoot: string) => ipcRenderer.invoke('repo:readTree', repoRoot),
  readFile: (repoRoot: string, relPath: string) =>
    ipcRenderer.invoke('repo:readFile', repoRoot, relPath),
  readFileAtCommit: (repoRoot: string, commitHash: string, relPath: string) =>
    ipcRenderer.invoke('repo:readFileAtCommit', repoRoot, commitHash, relPath),
  scanMermaidFiles: (repoRoot: string) => ipcRenderer.invoke('repo:scanMermaidFiles', repoRoot),
  gitStatus: (repoRoot: string) => ipcRenderer.invoke('repo:gitStatus', repoRoot),
  gitDiff: (repoRoot: string, relPath: string, mode?: 'working' | 'staged' | 'head') =>
    ipcRenderer.invoke('repo:gitDiff', repoRoot, relPath, mode),
  gitLog: (repoRoot: string, limit?: number) => ipcRenderer.invoke('repo:gitLog', repoRoot, limit),
  gitCommitFiles: (repoRoot: string, commitHash: string) =>
    ipcRenderer.invoke('repo:gitCommitFiles', repoRoot, commitHash),
  gitCommitDiff: (repoRoot: string, commitHash: string, relPath: string) =>
    ipcRenderer.invoke('repo:gitCommitDiff', repoRoot, commitHash, relPath),

  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximize: () => ipcRenderer.invoke('window:maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onMaximizedChange: (cb: (maximized: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, maximized: boolean) => cb(maximized);
    ipcRenderer.on('window:maximized-changed', listener);
    return () => {
      ipcRenderer.removeListener('window:maximized-changed', listener);
    };
  },
};

contextBridge.exposeInMainWorld('userVsAgent', api);
