export interface FileTreeNode {
  name: string;
  relPath: string;
  type: 'file' | 'directory';
  ext?: string;
  size?: number;
  children?: FileTreeNode[];
}

export interface ReadFileResult {
  relPath: string;
  content: string;
  size: number;
  isBinary: boolean;
  truncated: boolean;
  lineCount: number;
  encoding: string;
  eol: 'LF' | 'CRLF';
}

export interface RepoInfo {
  rootPath: string;
  name: string;
  isGitRepo: boolean;
  branch: string | null;
  isDemo?: boolean;
}

export interface RepoMermaidItem {
  id: string;
  relPath: string;
  title: string;
  sourceKind: 'mmd' | 'md';
  startLine: number;
  code: string;
}

export type GitStatusCode = 'M' | 'A' | 'D' | 'R' | 'U' | 'C';

export interface GitFileChange {
  relPath: string;
  indexStatus: string;
  workTreeStatus: string;
  statusLabel: GitStatusCode;
  staged: boolean;
  unstaged: boolean;
}

export interface GitStatusResult {
  isGitRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  changes: GitFileChange[];
}

export interface GitCommitInfo {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  relativeDate: string;
}

export interface GitCommitFile {
  relPath: string;
  status: string;
}

export type GitDiffMode = 'working' | 'staged' | 'head' | 'commit';

export interface GitDiffResult {
  relPath: string;
  diffText: string;
  mode: GitDiffMode;
  commitHash?: string;
}

export type ReviewTag = 'Bug' | 'Logic' | 'Perf' | 'Refactor' | 'Question' | 'Note';

export interface ReviewNote {
  id: string;
  repoRoot: string;
  relPath: string;
  lineNumber: number;
  endLineNumber?: number;
  functionName?: string;
  tag: ReviewTag;
  comment: string;
  codeSnippet: string;
  createdAt: number;
}

export interface UserVsAgentApi {
  selectFolder: () => Promise<RepoInfo | null>;
  openFolder: (folderPath: string) => Promise<RepoInfo | null>;
  readTree: (repoRoot: string) => Promise<FileTreeNode[]>;
  readFile: (repoRoot: string, relPath: string) => Promise<ReadFileResult>;
  readFileAtCommit: (
    repoRoot: string,
    commitHash: string,
    relPath: string,
  ) => Promise<ReadFileResult>;
  scanMermaidFiles: (repoRoot: string) => Promise<RepoMermaidItem[]>;
  gitStatus: (repoRoot: string) => Promise<GitStatusResult>;
  gitDiff: (
    repoRoot: string,
    relPath: string,
    mode?: 'working' | 'staged' | 'head',
  ) => Promise<GitDiffResult>;
  gitLog: (repoRoot: string, limit?: number) => Promise<GitCommitInfo[]>;
  gitCommitFiles: (repoRoot: string, commitHash: string) => Promise<GitCommitFile[]>;
  gitCommitDiff: (
    repoRoot: string,
    commitHash: string,
    relPath: string,
  ) => Promise<GitDiffResult>;
  windowMinimize: () => Promise<void>;
  windowMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;
  windowIsMaximized: () => Promise<boolean>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
}

declare global {
  interface Window {
    userVsAgent?: UserVsAgentApi;
  }
}
