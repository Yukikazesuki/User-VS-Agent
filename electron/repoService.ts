/**
 * PHYSICAL READ-ONLY REPOSITORY SERVICE
 *
 * Security invariant:
 * - Only read-only filesystem APIs (stat, readdir, open) are imported.
 * - Never writes, modifies, renames, deletes, or locks files in target repositories.
 * - All Git commands pass `--no-optional-locks` and `-c core.fsmonitor=false` so that
 *   concurrent AI coding agents working in the same repository experience zero lock contention.
 */
import { stat, readdir, open } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import type {
  FileTreeNode,
  GitCommitFile,
  GitCommitInfo,
  GitDiffResult,
  GitFileChange,
  GitStatusCode,
  GitStatusResult,
  ReadFileResult,
  RepoInfo,
  RepoMermaidItem,
} from '../shared/types';

const execFileAsync = promisify(execFile);

const MAX_READ_BYTES = 2 * 1024 * 1024; // 2 MB cap per file
const MAX_TREE_ENTRIES = 6000;
const MAX_TREE_DEPTH = 10;
const MAX_MERMAID_SCAN_BYTES = 512 * 1024;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'release',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  '.nuxt',
  '.cache',
  '.idea',
  '.vs',
  'coverage',
  '.pytest_cache',
  '.mypy_cache',
  'CMakeFiles',
]);

export function resolveSafePath(repoRoot: string, relPath: string): string {
  const normalizedRoot = path.resolve(repoRoot);
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(normalizedRoot, cleaned);
  const relative = path.relative(normalizedRoot, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Read-only guard: path escapes repository root (${relPath})`);
  }
  return resolved;
}

function toPosixRelPath(repoRoot: string, fullPath: string): string {
  return path.relative(repoRoot, fullPath).replace(/\\/g, '/');
}

async function runReadOnlyGit(
  repoRoot: string,
  args: string[],
): Promise<{ stdout: string; stderr: string; ok: boolean }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.quotepath=false',
        ...args,
      ],
      {
        cwd: repoRoot,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      },
    );
    return { stdout: stdout ?? '', stderr: stderr ?? '', ok: true };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    return {
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : String(err),
      ok: false,
    };
  }
}

export async function getRepoInfo(folderPath: string): Promise<RepoInfo | null> {
  const resolved = path.resolve(folderPath);
  try {
    const info = await stat(resolved);
    if (!info.isDirectory()) return null;
  } catch {
    return null;
  }

  const gitCheck = await runReadOnlyGit(resolved, ['rev-parse', '--is-inside-work-tree']);
  const isGitRepo = gitCheck.ok && gitCheck.stdout.trim() === 'true';
  let branch: string | null = null;
  if (isGitRepo) {
    const branchRes = await runReadOnlyGit(resolved, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branchRes.ok) {
      branch = branchRes.stdout.trim() || null;
    }
  }

  return {
    rootPath: resolved,
    name: path.basename(resolved) || resolved,
    isGitRepo,
    branch,
  };
}

export async function readTree(repoRoot: string): Promise<FileTreeNode[]> {
  const root = path.resolve(repoRoot);
  let count = 0;

  async function walk(dirPath: string, depth: number): Promise<FileTreeNode[]> {
    if (depth > MAX_TREE_DEPTH || count >= MAX_TREE_ENTRIES) return [];
    let entries;
    try {
      entries = await readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const dirs: FileTreeNode[] = [];
    const files: FileTreeNode[] = [];

    for (const entry of entries) {
      if (count >= MAX_TREE_ENTRIES) break;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(name)) continue;
        count++;
        const fullPath = path.join(dirPath, name);
        const children = await walk(fullPath, depth + 1);
        dirs.push({
          name,
          relPath: toPosixRelPath(root, fullPath),
          type: 'directory',
          children,
        });
      } else if (entry.isFile()) {
        count++;
        const fullPath = path.join(dirPath, name);
        const ext = path.extname(name).toLowerCase();
        files.push({
          name,
          relPath: toPosixRelPath(root, fullPath),
          type: 'file',
          ext,
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    return [...dirs, ...files];
  }

  return walk(root, 0);
}

async function readBufferBounded(
  fullPath: string,
  maxBytes: number,
): Promise<{ buffer: Buffer; totalSize: number; truncated: boolean }> {
  const handle = await open(fullPath, 'r');
  try {
    const fileStat = await handle.stat();
    const totalSize = fileStat.size;
    const bytesToRead = Math.min(totalSize, maxBytes);
    const buffer = Buffer.allocUnsafe(bytesToRead);
    if (bytesToRead > 0) {
      await handle.read(buffer, 0, bytesToRead, 0);
    }
    return {
      buffer,
      totalSize,
      truncated: totalSize > maxBytes,
    };
  } finally {
    await handle.close();
  }
}

function isBufferBinary(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192);
  let suspicious = 0;
  for (let i = 0; i < checkLen; i++) {
    const byte = buf[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious++;
    }
  }
  return checkLen > 0 && suspicious / checkLen > 0.3;
}

export async function readRepoFile(repoRoot: string, relPath: string): Promise<ReadFileResult> {
  const fullPath = resolveSafePath(repoRoot, relPath);
  const { buffer, totalSize, truncated } = await readBufferBounded(fullPath, MAX_READ_BYTES);
  const binary = isBufferBinary(buffer);
  if (binary) {
    return {
      relPath: relPath.replace(/\\/g, '/'),
      content: '',
      size: totalSize,
      isBinary: true,
      truncated,
      lineCount: 0,
      encoding: 'binary',
      eol: 'LF',
    };
  }

  const rawText = buffer.toString('utf8');
  const eol: 'LF' | 'CRLF' = rawText.includes('\r\n') ? 'CRLF' : 'LF';
  const normalized = rawText.replace(/\r\n/g, '\n');
  const lineCount = normalized.length === 0 ? 1 : normalized.split('\n').length;

  return {
    relPath: relPath.replace(/\\/g, '/'),
    content: normalized,
    size: totalSize,
    isBinary: false,
    truncated,
    lineCount,
    encoding: 'UTF-8',
    eol,
  };
}

export async function readRepoFileAtCommit(
  repoRoot: string,
  commitHash: string,
  relPath: string,
): Promise<ReadFileResult> {
  const cleanedPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!/^[a-fA-F0-9]{4,40}$/.test(commitHash)) {
    throw new Error('Invalid commit hash');
  }
  const res = await runReadOnlyGit(repoRoot, ['show', `${commitHash}:${cleanedPath}`]);
  if (!res.ok) {
    throw new Error(res.stderr || `Cannot read ${cleanedPath} at ${commitHash}`);
  }
  const rawText = res.stdout;
  const eol: 'LF' | 'CRLF' = rawText.includes('\r\n') ? 'CRLF' : 'LF';
  const normalized = rawText.replace(/\r\n/g, '\n');
  return {
    relPath: cleanedPath,
    content: normalized,
    size: Buffer.byteLength(rawText, 'utf8'),
    isBinary: false,
    truncated: false,
    lineCount: normalized.length === 0 ? 1 : normalized.split('\n').length,
    encoding: 'UTF-8',
    eol,
  };
}

export function extractMermaidBlocksFromMarkdown(
  relPath: string,
  markdownContent: string,
): RepoMermaidItem[] {
  const items: RepoMermaidItem[] = [];
  const lines = markdownContent.replace(/\r\n/g, '\n').split('\n');
  let lastHeading = path.basename(relPath);
  let inMermaid = false;
  let blockStartLine = 1;
  let buffer: string[] = [];
  let blockIndex = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inMermaid) {
      const headingMatch = line.match(/^\s*#{1,6}\s+(.+?)\s*$/);
      if (headingMatch) {
        lastHeading = headingMatch[1].replace(/[#*`]/g, '').trim();
      }
      if (/^\s*```+\s*mermaid\b/i.test(line)) {
        inMermaid = true;
        blockStartLine = i + 2;
        buffer = [];
      }
    } else {
      if (/^\s*```+\s*$/.test(line)) {
        const code = buffer.join('\n').trim();
        if (code.length > 0) {
          blockIndex++;
          items.push({
            id: `${relPath}#block-${blockIndex}`,
            relPath,
            title: blockIndex > 1 ? `${lastHeading} (#${blockIndex})` : lastHeading,
            sourceKind: 'md',
            startLine: blockStartLine,
            code,
          });
        }
        inMermaid = false;
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
  }
  return items;
}

export async function scanMermaidFiles(repoRoot: string): Promise<RepoMermaidItem[]> {
  const root = path.resolve(repoRoot);
  const items: RepoMermaidItem[] = [];
  let visited = 0;

  async function walk(dirPath: string, depth: number): Promise<void> {
    if (depth > MAX_TREE_DEPTH || visited >= MAX_TREE_ENTRIES) return;
    let entries;
    try {
      entries = await readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (visited >= MAX_TREE_ENTRIES) break;
      visited++;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (ext !== '.mmd' && ext !== '.md' && ext !== '.markdown') continue;
        try {
          const { buffer } = await readBufferBounded(fullPath, MAX_MERMAID_SCAN_BYTES);
          if (isBufferBinary(buffer)) continue;
          const text = buffer.toString('utf8');
          const relPath = toPosixRelPath(root, fullPath);
          if (ext === '.mmd') {
            const trimmed = text.trim();
            if (trimmed) {
              items.push({
                id: relPath,
                relPath,
                title: entry.name,
                sourceKind: 'mmd',
                startLine: 1,
                code: trimmed,
              });
            }
          } else {
            const extracted = extractMermaidBlocksFromMarkdown(relPath, text);
            items.push(...extracted);
          }
        } catch {
          // Ignore unreadable files
        }
      }
    }
  }

  await walk(root, 0);
  items.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return items;
}

function classifyGitStatus(x: string, y: string): GitStatusCode {
  if (x === '?' && y === '?') return 'U';
  if (x === 'A' || y === 'A') return 'A';
  if (x === 'D' || y === 'D') return 'D';
  if (x === 'R' || y === 'R') return 'R';
  if (x === 'U' || y === 'U') return 'C';
  return 'M';
}

export async function getGitStatus(repoRoot: string): Promise<GitStatusResult> {
  const res = await runReadOnlyGit(repoRoot, ['status', '--porcelain=v1', '-b', '-uall']);
  if (!res.ok) {
    return {
      isGitRepo: false,
      branch: null,
      ahead: 0,
      behind: 0,
      changes: [],
    };
  }

  const lines = res.stdout.replace(/\r\n/g, '\n').split('\n').filter(Boolean);
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  const changes: GitFileChange[] = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3).trim();
      const branchPart = header.split('...')[0].replace(/^No commits yet on /, '').trim();
      branch = branchPart || null;
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
      continue;
    }

    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let filePart = line.slice(3).trim();
    if (filePart.includes(' -> ')) {
      filePart = filePart.split(' -> ').pop()!.trim();
    }
    filePart = filePart.replace(/^"|"$/g, '').replace(/\\/g, '/');

    changes.push({
      relPath: filePart,
      indexStatus: x,
      workTreeStatus: y,
      statusLabel: classifyGitStatus(x, y),
      staged: x !== ' ' && x !== '?',
      unstaged: y !== ' ',
    });
  }

  return {
    isGitRepo: true,
    branch,
    ahead,
    behind,
    changes,
  };
}

export async function getGitDiff(
  repoRoot: string,
  relPath: string,
  mode: 'working' | 'staged' | 'head' = 'head',
): Promise<GitDiffResult> {
  const cleanedPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  let args: string[];
  if (mode === 'staged') {
    args = ['diff', '--cached', '--no-color', '-U3', '--', cleanedPath];
  } else if (mode === 'working') {
    args = ['diff', '--no-color', '-U3', '--', cleanedPath];
  } else {
    args = ['diff', 'HEAD', '--no-color', '-U3', '--', cleanedPath];
  }

  let res = await runReadOnlyGit(repoRoot, args);
  if (!res.ok && mode === 'head') {
    // Repo might have no commits yet; fall back to working tree diff
    res = await runReadOnlyGit(repoRoot, ['diff', '--no-color', '-U3', '--', cleanedPath]);
  }

  let diffText = res.stdout;

  // If empty, check if it's an untracked new file and synthesize a full-addition diff
  if (!diffText.trim()) {
    const statusRes = await runReadOnlyGit(repoRoot, [
      'status',
      '--porcelain=v1',
      '--',
      cleanedPath,
    ]);
    if (statusRes.ok && statusRes.stdout.trim().startsWith('??')) {
      try {
        const fileData = await readRepoFile(repoRoot, cleanedPath);
        if (!fileData.isBinary && fileData.content.length > 0) {
          const fileLines = fileData.content.split('\n');
          diffText = [
            `diff --git a/${cleanedPath} b/${cleanedPath}`,
            'new file mode 100644',
            '--- /dev/null',
            `+++ b/${cleanedPath}`,
            `@@ -0,0 +1,${fileLines.length} @@`,
            ...fileLines.map((l) => `+${l}`),
          ].join('\n');
        }
      } catch {
        // Ignore if file disappeared
      }
    }
  }

  return {
    relPath: cleanedPath,
    diffText,
    mode,
  };
}

export async function getGitLog(repoRoot: string, limit = 20): Promise<GitCommitInfo[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await runReadOnlyGit(repoRoot, [
    'log',
    `-n`,
    String(safeLimit),
    '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cr',
  ]);
  if (!res.ok || !res.stdout.trim()) return [];

  return res.stdout
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, shortHash, subject, author, relativeDate] = line.split('\x1f');
      return {
        hash: hash ?? '',
        shortHash: shortHash ?? '',
        subject: subject ?? '',
        author: author ?? '',
        relativeDate: relativeDate ?? '',
      };
    })
    .filter((c) => Boolean(c.hash));
}

export async function getGitCommitFiles(
  repoRoot: string,
  commitHash: string,
): Promise<GitCommitFile[]> {
  if (!/^[a-fA-F0-9]{4,40}$/.test(commitHash)) return [];
  const res = await runReadOnlyGit(repoRoot, [
    'diff-tree',
    '--no-commit-id',
    '--name-status',
    '-r',
    '--root',
    commitHash,
  ]);
  if (!res.ok || !res.stdout.trim()) return [];

  return res.stdout
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('\t');
      const statusRaw = (parts[0] ?? 'M').trim();
      const relPath = (parts[parts.length - 1] ?? '').trim().replace(/\\/g, '/');
      return {
        status: statusRaw[0] ?? 'M',
        relPath,
      };
    })
    .filter((item) => Boolean(item.relPath));
}

export async function getGitCommitDiff(
  repoRoot: string,
  commitHash: string,
  relPath: string,
): Promise<GitDiffResult> {
  const cleanedPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!/^[a-fA-F0-9]{4,40}$/.test(commitHash)) {
    return { relPath: cleanedPath, diffText: '', mode: 'commit', commitHash };
  }
  const res = await runReadOnlyGit(repoRoot, [
    'show',
    '--format=',
    '--no-color',
    '-U3',
    commitHash,
    '--',
    cleanedPath,
  ]);
  return {
    relPath: cleanedPath,
    diffText: res.ok ? res.stdout : '',
    mode: 'commit',
    commitHash,
  };
}
