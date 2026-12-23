export interface DeletedBlock {
  /** 1-based line number in the new file AFTER which these deleted lines appeared (0 = before line 1). */
  afterLine: number;
  lines: string[];
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  addedLines: number[];
}

export interface ParsedUnifiedDiff {
  addedLines: Set<number>;
  deletedBlocks: DeletedBlock[];
  hunks: DiffHunk[];
  totalAdded: number;
  totalDeleted: number;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

export function parseUnifiedDiff(diffText: string): ParsedUnifiedDiff {
  const addedLines = new Set<number>();
  const deletedBlocks: DeletedBlock[] = [];
  const hunks: DiffHunk[] = [];
  let totalAdded = 0;
  let totalDeleted = 0;

  if (!diffText || !diffText.trim()) {
    return { addedLines, deletedBlocks, hunks, totalAdded, totalDeleted };
  }

  const rawLines = diffText.replace(/\r\n/g, '\n').split('\n');
  let currentHunk: DiffHunk | null = null;
  let newLineNum = 0;
  let pendingDeleted: string[] = [];
  let pendingAfterLine = 0;

  const flushDeleted = () => {
    if (pendingDeleted.length > 0) {
      deletedBlocks.push({
        afterLine: pendingAfterLine,
        lines: pendingDeleted,
      });
      pendingDeleted = [];
    }
  };

  for (const line of rawLines) {
    const hunkMatch = line.match(HUNK_HEADER_RE);
    if (hunkMatch) {
      flushDeleted();
      const oldStart = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      currentHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        header: hunkMatch[5]?.trim() ?? '',
        addedLines: [],
      };
      hunks.push(currentHunk);
      newLineNum = newStart;
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) {
      flushDeleted();
      currentHunk = null;
      continue;
    }

    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }

    if (line.startsWith('+')) {
      flushDeleted();
      addedLines.add(newLineNum);
      currentHunk.addedLines.push(newLineNum);
      totalAdded++;
      newLineNum++;
    } else if (line.startsWith('-')) {
      if (pendingDeleted.length === 0) {
        pendingAfterLine = Math.max(0, newLineNum - 1);
      }
      pendingDeleted.push(line.slice(1));
      totalDeleted++;
    } else if (line.startsWith(' ') || line === '') {
      flushDeleted();
      if (line.startsWith(' ')) {
        newLineNum++;
      }
    }
  }

  flushDeleted();

  return {
    addedLines,
    deletedBlocks,
    hunks,
    totalAdded,
    totalDeleted,
  };
}
