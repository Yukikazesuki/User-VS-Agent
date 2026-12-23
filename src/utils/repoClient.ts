import type {
  FileTreeNode,
  GitCommitFile,
  GitCommitInfo,
  GitDiffResult,
  GitStatusResult,
  ReadFileResult,
  RepoInfo,
  RepoMermaidItem,
  ReviewNote,
} from '../../shared/types';
import {
  DEMO_FILE_TREE,
  DEMO_GIT_LOG,
  DEMO_GIT_STATUS,
  DEMO_REPO_INFO,
  DEMO_REPO_ROOT,
  getDemoCommitFiles,
  getDemoDiff,
  getDemoMermaidItems,
  readDemoFile,
} from '../data/demoWorkspace';

export function isDemoRepo(repoRoot: string): boolean {
  return repoRoot === DEMO_REPO_ROOT;
}

export function isElectronBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.userVsAgent);
}

export const repoClient = {
  async selectFolder(): Promise<RepoInfo | null> {
    if (!window.userVsAgent) return null;
    return window.userVsAgent.selectFolder();
  },

  async openFolder(folderPath: string): Promise<RepoInfo | null> {
    if (isDemoRepo(folderPath)) return DEMO_REPO_INFO;
    if (!window.userVsAgent) return null;
    return window.userVsAgent.openFolder(folderPath);
  },

  async readTree(repoRoot: string): Promise<FileTreeNode[]> {
    if (isDemoRepo(repoRoot)) return DEMO_FILE_TREE;
    if (!window.userVsAgent) return [];
    return window.userVsAgent.readTree(repoRoot);
  },

  async readFile(repoRoot: string, relPath: string): Promise<ReadFileResult> {
    if (isDemoRepo(repoRoot)) return readDemoFile(relPath);
    if (!window.userVsAgent) {
      throw new Error('Electron bridge unavailable');
    }
    return window.userVsAgent.readFile(repoRoot, relPath);
  },

  async readFileAtCommit(
    repoRoot: string,
    commitHash: string,
    relPath: string,
  ): Promise<ReadFileResult> {
    if (isDemoRepo(repoRoot)) return readDemoFile(relPath);
    if (!window.userVsAgent) {
      throw new Error('Electron bridge unavailable');
    }
    return window.userVsAgent.readFileAtCommit(repoRoot, commitHash, relPath);
  },

  async scanMermaidFiles(repoRoot: string): Promise<RepoMermaidItem[]> {
    if (isDemoRepo(repoRoot)) return getDemoMermaidItems();
    if (!window.userVsAgent) return [];
    return window.userVsAgent.scanMermaidFiles(repoRoot);
  },

  async gitStatus(repoRoot: string): Promise<GitStatusResult> {
    if (isDemoRepo(repoRoot)) return DEMO_GIT_STATUS;
    if (!window.userVsAgent) {
      return { isGitRepo: false, branch: null, ahead: 0, behind: 0, changes: [] };
    }
    return window.userVsAgent.gitStatus(repoRoot);
  },

  async gitDiff(
    repoRoot: string,
    relPath: string,
    mode: 'working' | 'staged' | 'head' = 'head',
  ): Promise<GitDiffResult> {
    if (isDemoRepo(repoRoot)) return getDemoDiff(relPath);
    if (!window.userVsAgent) {
      return { relPath, diffText: '', mode };
    }
    return window.userVsAgent.gitDiff(repoRoot, relPath, mode);
  },

  async gitLog(repoRoot: string, limit = 20): Promise<GitCommitInfo[]> {
    if (isDemoRepo(repoRoot)) return DEMO_GIT_LOG;
    if (!window.userVsAgent) return [];
    return window.userVsAgent.gitLog(repoRoot, limit);
  },

  async gitCommitFiles(repoRoot: string, commitHash: string): Promise<GitCommitFile[]> {
    if (isDemoRepo(repoRoot)) return getDemoCommitFiles(commitHash);
    if (!window.userVsAgent) return [];
    return window.userVsAgent.gitCommitFiles(repoRoot, commitHash);
  },

  async gitCommitDiff(
    repoRoot: string,
    commitHash: string,
    relPath: string,
  ): Promise<GitDiffResult> {
    if (isDemoRepo(repoRoot)) {
      return { ...getDemoDiff(relPath), mode: 'commit', commitHash };
    }
    if (!window.userVsAgent) {
      return { relPath, diffText: '', mode: 'commit', commitHash };
    }
    return window.userVsAgent.gitCommitDiff(repoRoot, commitHash, relPath);
  },
};

export function detectMonacoLanguage(relPath: string): string {
  const lower = relPath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile' || base.endsWith('.mk')) return 'shell';

  const ext = base.includes('.') ? `.${base.split('.').pop()}` : '';
  const map: Record<string, string> = {
    '.c': 'c',
    '.h': 'c',
    '.cpp': 'cpp',
    '.cc': 'cpp',
    '.cxx': 'cpp',
    '.hpp': 'cpp',
    '.hh': 'cpp',
    '.hxx': 'cpp',
    '.ino': 'cpp',
    '.py': 'python',
    '.pyw': 'python',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.mts': 'typescript',
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.json': 'json',
    '.md': 'markdown',
    '.markdown': 'markdown',
    '.css': 'css',
    '.scss': 'scss',
    '.less': 'less',
    '.html': 'html',
    '.htm': 'html',
    '.xml': 'xml',
    '.svg': 'xml',
    '.yaml': 'yaml',
    '.yml': 'yaml',
    '.rs': 'rust',
    '.go': 'go',
    '.java': 'java',
    '.cs': 'csharp',
    '.sh': 'shell',
    '.bash': 'shell',
    '.ps1': 'powershell',
    '.sql': 'sql',
    '.ini': 'ini',
    '.toml': 'ini',
    '.mmd': 'plaintext',
  };
  return map[ext] ?? 'plaintext';
}

export function getDisplayLanguageLabel(monacoLang: string): string {
  const labels: Record<string, string> = {
    c: 'C',
    cpp: 'C++',
    python: 'Python',
    typescript: 'TypeScript',
    javascript: 'JavaScript',
    json: 'JSON',
    markdown: 'Markdown',
    css: 'CSS',
    html: 'HTML',
    yaml: 'YAML',
    rust: 'Rust',
    go: 'Go',
    shell: 'Shell',
    powershell: 'PowerShell',
    plaintext: 'Plain Text',
  };
  return labels[monacoLang] ?? monacoLang.toUpperCase();
}

export function flattenFileTree(nodes: FileTreeNode[]): FileTreeNode[] {
  const result: FileTreeNode[] = [];
  const walk = (list: FileTreeNode[]) => {
    for (const node of list) {
      if (node.type === 'file') {
        result.push(node);
      } else if (node.children) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

export function extractCodeSnippet(content: string, lineNumber: number, radius = 2): string {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const start = Math.max(1, lineNumber - radius);
  const end = Math.min(lines.length, lineNumber + radius);
  const pad = String(end).length;
  const out: string[] = [];
  for (let ln = start; ln <= end; ln++) {
    const marker = ln === lineNumber ? '>' : ' ';
    out.push(`${marker} ${String(ln).padStart(pad, ' ')} | ${lines[ln - 1]}`);
  }
  return out.join('\n');
}

export function formatReviewNotesForAi(repoName: string, notes: ReviewNote[]): string {
  if (notes.length === 0) return '';

  const lines: string[] = [
    `## Code Review Feedback (${repoName})`,
    '',
    '请基于以下逐行审阅意见核对并修改相关代码：',
    '',
  ];

  notes.forEach((note, idx) => {
    const lang = detectMonacoLanguage(note.relPath);
    const fnPart = note.functionName ? ` (in \`${note.functionName}\`)` : '';
    const linePart =
      note.endLineNumber && note.endLineNumber !== note.lineNumber
        ? `${note.lineNumber}-${note.endLineNumber}`
        : `${note.lineNumber}`;

    lines.push(`### ${idx + 1}. \`${note.relPath}:${linePart}\`${fnPart} [${note.tag}]`);
    lines.push(`\`\`\`${lang === 'plaintext' ? '' : lang}`);
    lines.push(note.codeSnippet);
    lines.push('```');
    lines.push(`**批注意见：** ${note.comment}`);
    lines.push('');
  });

  return lines.join('\n').trim() + '\n';
}
