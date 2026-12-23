import type { DiffHunk } from './diffParser';
import type { FunctionCfg } from './cfgParser';

export interface GhostDecorationRange {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  /** True for the immediate upcoming Tab semantic chunk on the active cursor line */
  isNextChunk?: boolean;
}

export interface GhostSegment {
  /** 1-based inclusive real start line */
  startLine: number;
  /** 1-based inclusive real end line */
  endLine: number;
  /** Specific 1-based real target lines inside the segment (null = all non-blank lines in [startLine, endLine]) */
  targetLines: Set<number> | null;
  /** Human-readable label shown in block selector dropdown */
  label: string;
}

export interface GhostStats {
  totalChars: number;
  revealedChars: number;
  percent: number;
  totalTargetLines: number;
  completedTargetLines: number;
  wpm: number;
  isComplete: boolean;
  segmentIndex: number;
  segmentCount: number;
}

export interface GhostProjection {
  /** Text rendered inside Monaco while in Ghost mode (surrounding code is normal; unreached segment tail is collapsed) */
  displayText: string;
  /** 0-indexed array mapping (displayLine - 1) -> 1-based real line number */
  displayToReal: number[];
  /** Maps visible 1-based real line -> 1-based display line */
  realToDisplay: Map<number, number>;
  /** 1-based cursor line in display buffer */
  cursorDisplayLine: number;
  /** 1-based cursor column in display buffer */
  cursorDisplayCol: number;
  /** Compact Copilot-style Ghost Text decorations (strictly current line + at most 1 preview line) */
  ghostDecorations: GhostDecorationRange[];
  /** Number of unreached lines still queued inside the current small segment */
  hiddenRemainingInSegment: number;
}

export interface GhostTypingState {
  lines: string[];
  /** Ordered list of small focused segments (either logical code chunks or Git Diff hunks) */
  segments: GhostSegment[];
  activeSegmentIndex: number;
  /** 1 = current line only; 2 = current line + 1 next preview line (Copilot style) */
  previewLines: 1 | 2;
  /** Per 0-based real line index, how many chars are revealed */
  revealedCols: number[];
  /** 1-based active real cursor line */
  cursorLine: number;
  /** 1-based active cursor column */
  cursorCol: number;
  /** True after user types until simulated Ctrl+S */
  dirty: boolean;
  /** Keystroke timestamps for rolling WPM */
  keystrokeTimestamps: number[];
  /** Whether user is currently positioned inside the active segment */
  isDiffMode: boolean;
}

const DEFAULT_SEGMENT_CODE_LINES = 10;

export function leadingIndentLen(line: string): number {
  let i = 0;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
    i++;
  }
  return i;
}

export function trailingCodeEnd(line: string): number {
  let end = line.length;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    end--;
  }
  return end;
}

/**
 * Computes a natural Copilot/Codex-like partial completion chunk end (0-based exclusive index)
 * starting from `fromCol` on `line`, splitting cleanly on semantic code boundaries
 * (e.g. `= `, `; `, `, `, `(`, `&& `, `|| `, `->`, `or `, `and `) around 10-22 chars.
 */
export function findNextSemanticChunkEnd(line: string, fromCol: number): number {
  const codeEnd = trailingCodeEnd(line);
  const start = Math.max(leadingIndentLen(line), fromCol);
  const remaining = codeEnd - start;

  if (remaining <= 0) return line.length;
  // Short remaining clause -> accept cleanly to end of line
  if (remaining <= 16) return line.length;

  const MIN_CHUNK = 7;
  const IDEAL_LEN = 15;
  const MAX_CHUNK = 24;
  const TAIL_ABSORB = 7;

  const scanStart = start + MIN_CHUNK;
  const scanEnd = Math.min(codeEnd, start + MAX_CHUNK);

  let bestPos = -1;
  let bestScore = -Infinity;

  const consider = (pos: number, baseScore: number) => {
    if (pos < scanStart || pos > scanEnd) return;
    // Avoid splitting right before a tiny 1-5 char orphan unless we'll absorb it anyway
    const tail = codeEnd - pos;
    if (tail > 0 && tail < 4) return;
    const distPenalty = Math.abs(pos - start - IDEAL_LEN) * 1.6;
    const score = baseScore - distPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestPos = pos;
    }
  };

  for (let i = scanStart; i <= scanEnd; i++) {
    const prev = line[i - 1] ?? '';
    const prev2 = line.slice(Math.max(0, i - 2), i);
    const prev3 = line.slice(Math.max(0, i - 3), i);
    const prev4 = line.slice(Math.max(0, i - 4), i);
    const cur = line[i] ?? '';

    // Tier 1: Strong clause / assignment / logical boundaries (prefer stopping right after trailing space)
    if (prev2 === '; ' || prev2 === ', ' || prev2 === ': ') {
      consider(i, 105);
    } else if (
      prev3 === ' = ' ||
      prev4 === ' == ' ||
      prev4 === ' != ' ||
      prev4 === ' <= ' ||
      prev4 === ' >= ' ||
      prev4 === ' && ' ||
      prev4 === ' || ' ||
      prev4 === ' or ' ||
      prev4 === ' in '
    ) {
      consider(i, 100);
    } else if (line.slice(Math.max(0, i - 5), i) === ' and ') {
      consider(i, 100);
    } else if (prev === ';' || prev === ',') {
      consider(i, 92);
    }
    // Tier 2: Function call / operator / member access boundaries
    else if (prev === '(' || prev === '{' || prev === '[') {
      consider(i, 84);
    } else if (prev2 === '->' || prev2 === '::') {
      consider(i, 82);
    } else if (prev3 === ' + ' || prev3 === ' - ' || prev3 === ' * ' || prev3 === ' / ') {
      consider(i, 86);
    } else if (prev === ')' || prev === ']') {
      // If immediately followed by space or operator, nice stop point
      if (cur === ' ' || cur === ';' || cur === ',' || cur === '.') {
        consider(i, 80);
      }
    } else if (prev === '.') {
      consider(i, 72);
    }
    // Tier 3: Clean space after a token
    else if (prev === ' ' && cur !== ' ') {
      consider(i, 62);
    }
  }

  // Medium line (17-26 chars) with no good mid-line boundary -> accept full line cleanly
  if (bestPos === -1) {
    if (remaining <= 26) return line.length;
    bestPos = Math.min(codeEnd, start + 18);
  }

  // Absorb tiny trailing suffixes (like `);` or `) {`) so user isn't left with 2 punctuation chars
  if (codeEnd - bestPos <= TAIL_ABSORB) {
    return line.length;
  }

  return bestPos;
}

function getActiveSegment(state: Pick<GhostTypingState, 'segments' | 'activeSegmentIndex'>): GhostSegment | null {
  return state.segments[state.activeSegmentIndex] ?? null;
}

export function isRealLineInActiveSegmentTarget(
  state: Pick<GhostTypingState, 'lines' | 'segments' | 'activeSegmentIndex'>,
  realLine: number,
): boolean {
  const seg = getActiveSegment(state);
  if (!seg) return false;
  if (realLine < seg.startLine || realLine > seg.endLine) return false;
  if ((state.lines[realLine - 1] ?? '').trim().length === 0) return false;
  if (seg.targetLines !== null) {
    return seg.targetLines.has(realLine);
  }
  return true;
}

/**
 * Splits a file into realistic small editing segments (~8-12 non-blank lines each),
 * anchored cleanly inside function bodies when CFG info is available so headers and
 * surrounding functions stay visible as normal syntax-highlighted code.
 */
export function buildSmallCodeSegments(
  lines: string[],
  functions?: FunctionCfg[],
  maxLinesPerSegment = DEFAULT_SEGMENT_CODE_LINES,
): GhostSegment[] {
  const segments: GhostSegment[] = [];

  const formatRange = (s: number, e: number) => (s === e ? `L${s}` : `L${s}-L${e}`);

  const pushChunkedRange = (rangeStart: number, rangeEnd: number, namePrefix?: string) => {
    let curStart: number | null = null;
    let codeCount = 0;
    let lastCodeLine = rangeStart;
    const localChunks: Array<{ startLine: number; endLine: number }> = [];

    for (let ln = Math.max(1, rangeStart); ln <= Math.min(lines.length, rangeEnd); ln++) {
      if (lines[ln - 1].trim().length === 0) continue;
      if (curStart === null) curStart = ln;
      lastCodeLine = ln;
      codeCount++;
      if (codeCount >= maxLinesPerSegment) {
        localChunks.push({ startLine: curStart, endLine: lastCodeLine });
        curStart = null;
        codeCount = 0;
      }
    }
    if (curStart !== null) {
      localChunks.push({ startLine: curStart, endLine: lastCodeLine });
    }

    localChunks.forEach((chunk, idx) => {
      const partSuffix = localChunks.length > 1 ? ` #${idx + 1}` : '';
      const base = namePrefix ? `${namePrefix}()${partSuffix}` : `Block ${segments.length + 1}`;
      segments.push({
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        targetLines: null,
        label: `${base} · ${formatRange(chunk.startLine, chunk.endLine)}`,
      });
    });
  };

  if (functions && functions.length > 0) {
    for (const fn of functions) {
      // Keep the function signature line (and closing brace if multi-line) as normal visible code!
      const bodyStart = fn.endLine - fn.startLine >= 2 ? fn.startLine + 1 : fn.startLine;
      const bodyEnd = fn.endLine - fn.startLine >= 2 ? fn.endLine - 1 : fn.endLine;
      pushChunkedRange(bodyStart, bodyEnd, fn.name);
    }
  }

  if (segments.length === 0) {
    pushChunkedRange(1, lines.length);
  }

  return segments;
}

export function buildDiffSegments(hunks: DiffHunk[], addedLines: Set<number>, totalLines: number): GhostSegment[] {
  const segments: GhostSegment[] = [];
  const formatRange = (s: number, e: number) => (s === e ? `L${s}` : `L${s}-L${e}`);

  for (const hunk of hunks) {
    const validAdded = hunk.addedLines
      .filter((ln) => ln >= 1 && ln <= totalLines)
      .sort((a, b) => a - b);
    if (validAdded.length === 0) continue;
    const startLine = validAdded[0];
    const endLine = validAdded[validAdded.length - 1];
    segments.push({
      startLine,
      endLine,
      targetLines: new Set(validAdded),
      label: `Diff Hunk ${segments.length + 1} · ${formatRange(startLine, endLine)}`,
    });
  }

  if (segments.length === 0 && addedLines.size > 0) {
    const sorted = Array.from(addedLines)
      .filter((ln) => ln >= 1 && ln <= totalLines)
      .sort((a, b) => a - b);
    if (sorted.length > 0) {
      segments.push({
        startLine: sorted[0],
        endLine: sorted[sorted.length - 1],
        targetLines: new Set(sorted),
        label: `Diff · ${formatRange(sorted[0], sorted[sorted.length - 1])}`,
      });
    }
  }

  return segments;
}

function buildRevealedColsForSegment(lines: string[], seg: GhostSegment | null): {
  revealedCols: number[];
  firstLine: number;
  firstCol: number;
} {
  // Everything outside the active small segment starts 100% revealed (normal crisp code!)
  const revealedCols = lines.map((line) => line.length);

  if (!seg) {
    return { revealedCols, firstLine: 1, firstCol: 1 };
  }

  let firstTarget: number | null = null;
  for (let ln = seg.startLine; ln <= seg.endLine; ln++) {
    const text = lines[ln - 1] ?? '';
    if (text.trim().length === 0) continue;
    if (seg.targetLines !== null && !seg.targetLines.has(ln)) continue;
    revealedCols[ln - 1] = 0;
    if (firstTarget === null) firstTarget = ln;
  }

  const startLn = firstTarget ?? seg.startLine;
  const indent = leadingIndentLen(lines[startLn - 1] ?? '');
  if (firstTarget !== null) {
    revealedCols[startLn - 1] = indent;
  }

  return {
    revealedCols,
    firstLine: startLn,
    firstCol: indent + 1,
  };
}

function findNextUnrevealedInSegment(
  lines: string[],
  seg: GhostSegment | null,
  revealedCols: number[],
  fromLine: number,
): number | null {
  if (!seg) return null;
  const start = Math.max(seg.startLine, fromLine);
  for (let ln = start; ln <= seg.endLine; ln++) {
    const text = lines[ln - 1] ?? '';
    if (text.trim().length === 0) continue;
    if (seg.targetLines !== null && !seg.targetLines.has(ln)) continue;
    if (revealedCols[ln - 1] < text.length) {
      return ln;
    }
  }
  return null;
}

function findPrevRevealedInSegment(
  lines: string[],
  seg: GhostSegment | null,
  revealedCols: number[],
  beforeLine: number,
): number | null {
  if (!seg) return null;
  const end = Math.min(seg.endLine, beforeLine);
  for (let ln = end; ln >= seg.startLine; ln--) {
    const text = lines[ln - 1] ?? '';
    if (text.trim().length === 0) continue;
    if (seg.targetLines !== null && !seg.targetLines.has(ln)) continue;
    if (revealedCols[ln - 1] > leadingIndentLen(text)) {
      return ln;
    }
  }
  return null;
}

export interface CreateGhostOptions {
  diffAddedLines?: Set<number> | null;
  diffHunks?: DiffHunk[];
  functions?: FunctionCfg[];
  previewLines?: 1 | 2;
}

export function createGhostState(
  content: string,
  diffAddedLinesOrOptions: Set<number> | CreateGhostOptions | null = null,
): GhostTypingState {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let opts: CreateGhostOptions;
  if (diffAddedLinesOrOptions instanceof Set) {
    opts = { diffAddedLines: diffAddedLinesOrOptions };
  } else {
    opts = diffAddedLinesOrOptions ?? {};
  }

  const isDiffMode = Boolean(opts.diffAddedLines && opts.diffAddedLines.size > 0);
  const segments = isDiffMode
    ? buildDiffSegments(opts.diffHunks ?? [], opts.diffAddedLines!, lines.length)
    : buildSmallCodeSegments(lines, opts.functions);

  const activeSeg = segments[0] ?? null;
  const { revealedCols, firstLine, firstCol } = buildRevealedColsForSegment(lines, activeSeg);

  return {
    lines,
    segments,
    activeSegmentIndex: 0,
    previewLines: opts.previewLines ?? 2,
    revealedCols,
    cursorLine: firstLine,
    cursorCol: firstCol,
    dirty: false,
    keystrokeTimestamps: [],
    isDiffMode,
  };
}

function activateSegmentIndex(
  state: GhostTypingState,
  nextIndex: number,
  keepDirty = true,
): GhostTypingState {
  if (nextIndex < 0 || nextIndex >= state.segments.length) return state;
  const seg = state.segments[nextIndex];
  const { revealedCols, firstLine, firstCol } = buildRevealedColsForSegment(state.lines, seg);
  return {
    ...state,
    activeSegmentIndex: nextIndex,
    revealedCols,
    cursorLine: firstLine,
    cursorCol: firstCol,
    dirty: keepDirty ? state.dirty : false,
  };
}

export function activateNextGhostSegment(state: GhostTypingState): GhostTypingState {
  if (state.segments.length <= 1) return state;
  const nextIdx = (state.activeSegmentIndex + 1) % state.segments.length;
  return activateSegmentIndex(state, nextIdx, true);
}

export function selectGhostSegment(state: GhostTypingState, segmentIndex: number): GhostTypingState {
  if (segmentIndex < 0 || segmentIndex >= state.segments.length) return state;
  return activateSegmentIndex(state, segmentIndex, true);
}

/**
 * Sets a user-chosen custom Ghost-Typing range [startRealLine..endRealLine].
 * - If endRealLine > startRealLine (explicit multi-line selection), ghosts EXACTLY those lines.
 * - If endRealLine is omitted or equals startRealLine, starts a neat ~10-line block right at startRealLine.
 * All code before and after this custom range stays 100% normal syntax-highlighted code.
 */
export function setCustomGhostRange(
  state: GhostTypingState,
  startRealLine: number,
  endRealLine?: number,
  customLabel?: string,
): GhostTypingState {
  const total = state.lines.length;
  if (total === 0) return state;

  let startLn = Math.max(1, Math.min(total, Math.min(startRealLine, endRealLine ?? startRealLine)));
  let endLn: number;

  if (endRealLine !== undefined && endRealLine !== startRealLine) {
    endLn = Math.max(1, Math.min(total, Math.max(startRealLine, endRealLine)));
  } else {
    // Advance startLn past leading blank lines if user clicked an empty line
    while (startLn < total && state.lines[startLn - 1].trim().length === 0) {
      startLn++;
    }
    endLn = startLn;
    let codeCount = 0;
    for (let ln = startLn; ln <= total; ln++) {
      if (state.lines[ln - 1].trim().length > 0) {
        endLn = ln;
        codeCount++;
        if (codeCount >= DEFAULT_SEGMENT_CODE_LINES) break;
      }
    }
  }

  // Ensure at least one non-blank line exists in [startLn..endLn]
  let hasCode = false;
  for (let ln = startLn; ln <= endLn; ln++) {
    if (state.lines[ln - 1].trim().length > 0) {
      hasCode = true;
      break;
    }
  }
  if (!hasCode) return state;

  const rangeText = startLn === endLn ? `L${startLn}` : `L${startLn}-L${endLn}`;
  const customSeg: GhostSegment = {
    startLine: startLn,
    endLine: endLn,
    targetLines: null,
    label: customLabel ? `${customLabel} · ${rangeText}` : `Custom · ${rangeText}`,
  };

  // Replace previous custom segment if one exists, otherwise append cleanly
  const existingCustomIdx = state.segments.findIndex((s) => s.label.startsWith('Custom · '));
  let nextSegments: GhostSegment[];
  let nextIdx: number;

  if (!customLabel && existingCustomIdx >= 0) {
    nextSegments = state.segments.slice();
    nextSegments[existingCustomIdx] = customSeg;
    nextIdx = existingCustomIdx;
  } else {
    const exactMatchIdx = state.segments.findIndex(
      (s) => s.startLine === startLn && s.endLine === endLn && s.targetLines === null,
    );
    if (exactMatchIdx >= 0) {
      nextSegments = state.segments;
      nextIdx = exactMatchIdx;
    } else {
      nextSegments = [...state.segments, customSeg];
      nextIdx = nextSegments.length - 1;
    }
  }

  const { revealedCols, firstLine, firstCol } = buildRevealedColsForSegment(state.lines, customSeg);
  return {
    ...state,
    segments: nextSegments,
    activeSegmentIndex: nextIdx,
    revealedCols,
    cursorLine: firstLine,
    cursorCol: firstCol,
    isDiffMode: false,
  };
}

export function setGhostPreviewLines(state: GhostTypingState, previewLines: 1 | 2): GhostTypingState {
  if (state.previewLines === previewLines) return state;
  return { ...state, previewLines };
}

function recordKeystroke(timestamps: number[], now: number): number[] {
  const cutoff = now - 30_000;
  const filtered = timestamps.filter((t) => t >= cutoff);
  filtered.push(now);
  return filtered;
}

/**
 * If cursor is on a real line outside the active segment when the user starts typing,
 * seamlessly activates a localized segment right at the cursor line so lines above stay normal.
 */
function ensureActiveSegmentAtCursor(state: GhostTypingState): GhostTypingState {
  const seg = getActiveSegment(state);
  if (seg && state.cursorLine >= seg.startLine && state.cursorLine <= seg.endLine) {
    return state;
  }

  // If cursor matches the start of an existing segment, activate that segment directly
  const startMatchIdx = state.segments.findIndex((s) => s.startLine === state.cursorLine);
  if (startMatchIdx >= 0) {
    return activateSegmentIndex(state, startMatchIdx, true);
  }

  // In full-file mode, start a clean localized segment right at cursorLine (never graying lines above!)
  if (!state.isDiffMode && state.lines[state.cursorLine - 1]?.trim().length > 0) {
    return setCustomGhostRange(state, state.cursorLine);
  }

  return state;
}

export function stepGhostChar(rawState: GhostTypingState, now = Date.now()): GhostTypingState {
  const state = ensureActiveSegmentAtCursor(rawState);
  const seg = getActiveSegment(state);
  if (!seg) return state;

  const revealedCols = state.revealedCols.slice();
  let lineNum = state.cursorLine;
  const currentLineText = state.lines[lineNum - 1] ?? '';

  const currentLineAvailable =
    isRealLineInActiveSegmentTarget(state, lineNum) &&
    revealedCols[lineNum - 1] < currentLineText.length;

  if (!currentLineAvailable) {
    const nextLn = findNextUnrevealedInSegment(state.lines, seg, revealedCols, lineNum + 1);
    if (nextLn === null) {
      // Finished this small segment -> smoothly advance into the next segment and reveal 1st char!
      if (state.activeSegmentIndex + 1 < state.segments.length) {
        const nextSegState = activateSegmentIndex(state, state.activeSegmentIndex + 1, true);
        return stepGhostChar(nextSegState, now);
      }
      return state;
    }
    lineNum = nextLn;
  }

  const text = state.lines[lineNum - 1];
  const indent = leadingIndentLen(text);
  let col = revealedCols[lineNum - 1];

  if (col < indent) {
    col = indent;
  }

  if (col < text.length) {
    col += 1;
  }

  // Auto-skip redundant multi-space runs
  if (col < text.length && text[col - 1] === ' ' && text[col] === ' ') {
    while (col < text.length && text[col] === ' ') {
      col++;
    }
  }

  if (col >= trailingCodeEnd(text)) {
    col = text.length;
  }

  revealedCols[lineNum - 1] = col;

  return {
    ...state,
    revealedCols,
    cursorLine: lineNum,
    cursorCol: col + 1,
    dirty: true,
    keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
  };
}

export function stepGhostEnter(rawState: GhostTypingState, now = Date.now()): GhostTypingState {
  const state = ensureActiveSegmentAtCursor(rawState);
  const seg = getActiveSegment(state);
  if (!seg) return state;

  const lineNum = state.cursorLine;
  const text = state.lines[lineNum - 1] ?? '';
  const curCol = state.revealedCols[lineNum - 1] ?? 0;

  if (isRealLineInActiveSegmentTarget(state, lineNum) && curCol < trailingCodeEnd(text)) {
    return stepGhostChar(state, now);
  }

  const revealedCols = state.revealedCols.slice();
  if (isRealLineInActiveSegmentTarget(state, lineNum)) {
    revealedCols[lineNum - 1] = text.length;
  }

  const nextLn = findNextUnrevealedInSegment(state.lines, seg, revealedCols, lineNum + 1);
  if (nextLn === null) {
    if (state.activeSegmentIndex + 1 < state.segments.length) {
      const nextSegState = activateSegmentIndex(state, state.activeSegmentIndex + 1, true);
      return {
        ...nextSegState,
        dirty: true,
        keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
      };
    }
    return {
      ...state,
      revealedCols,
      cursorCol: text.length + 1,
      dirty: true,
      keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
    };
  }

  const nextIndent = leadingIndentLen(state.lines[nextLn - 1]);
  if (revealedCols[nextLn - 1] < nextIndent) {
    revealedCols[nextLn - 1] = nextIndent;
  }

  return {
    ...state,
    revealedCols,
    cursorLine: nextLn,
    cursorCol: revealedCols[nextLn - 1] + 1,
    dirty: true,
    keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
  };
}

/**
 * Copilot / Codex style Tab: accepts ONE natural semantic chunk (~10-22 chars) on the current line.
 * When the current line is already finished, smoothly hops to the next unrevealed line and accepts
 * its first semantic chunk (or advances into the next focused block/hunk).
 */
export function stepGhostTabChunk(rawState: GhostTypingState, now = Date.now()): GhostTypingState {
  const state = ensureActiveSegmentAtCursor(rawState);
  const seg = getActiveSegment(state);
  if (!seg) return state;

  const revealedCols = state.revealedCols.slice();
  let targetLn = state.cursorLine;
  const curText = state.lines[targetLn - 1] ?? '';

  if (
    !isRealLineInActiveSegmentTarget(state, targetLn) ||
    revealedCols[targetLn - 1] >= trailingCodeEnd(curText)
  ) {
    const nextLn = findNextUnrevealedInSegment(state.lines, seg, revealedCols, targetLn + 1);
    if (nextLn === null) {
      if (state.activeSegmentIndex + 1 < state.segments.length) {
        const nextSegState = activateSegmentIndex(state, state.activeSegmentIndex + 1, true);
        return stepGhostTabChunk(nextSegState, now);
      }
      return state;
    }
    targetLn = nextLn;
  }

  const lineText = state.lines[targetLn - 1];
  const indent = leadingIndentLen(lineText);
  const startCol = Math.max(indent, revealedCols[targetLn - 1]);
  const nextCol = findNextSemanticChunkEnd(lineText, startCol);
  revealedCols[targetLn - 1] = nextCol;

  return {
    ...state,
    revealedCols,
    cursorLine: targetLn,
    cursorCol: nextCol + 1,
    dirty: true,
    keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
  };
}

export function stepGhostTabAcceptLine(rawState: GhostTypingState, now = Date.now()): GhostTypingState {
  const state = ensureActiveSegmentAtCursor(rawState);
  const seg = getActiveSegment(state);
  if (!seg) return state;

  const revealedCols = state.revealedCols.slice();
  let targetLn = state.cursorLine;
  const curText = state.lines[targetLn - 1] ?? '';

  if (
    !isRealLineInActiveSegmentTarget(state, targetLn) ||
    revealedCols[targetLn - 1] >= curText.length
  ) {
    const nextLn = findNextUnrevealedInSegment(state.lines, seg, revealedCols, targetLn + 1);
    if (nextLn === null) {
      if (state.activeSegmentIndex + 1 < state.segments.length) {
        const nextSegState = activateSegmentIndex(state, state.activeSegmentIndex + 1, true);
        return {
          ...nextSegState,
          dirty: true,
          keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
        };
      }
      return state;
    }
    targetLn = nextLn;
  }

  // Adopt entire current line
  revealedCols[targetLn - 1] = state.lines[targetLn - 1].length;

  // Move smoothly to next unrevealed line in this small segment
  const afterLn = findNextUnrevealedInSegment(state.lines, seg, revealedCols, targetLn + 1);
  if (afterLn !== null) {
    const nextIndent = leadingIndentLen(state.lines[afterLn - 1]);
    if (revealedCols[afterLn - 1] < nextIndent) {
      revealedCols[afterLn - 1] = nextIndent;
    }
    return {
      ...state,
      revealedCols,
      cursorLine: afterLn,
      cursorCol: revealedCols[afterLn - 1] + 1,
      dirty: true,
      keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
    };
  }

  // Segment finished! If another segment follows (e.g., next Diff hunk), prepare it cleanly on next Tab/Enter
  return {
    ...state,
    revealedCols,
    cursorLine: targetLn,
    cursorCol: state.lines[targetLn - 1].length + 1,
    dirty: true,
    keystrokeTimestamps: recordKeystroke(state.keystrokeTimestamps, now),
  };
}

export function stepGhostBackspace(state: GhostTypingState): GhostTypingState {
  const seg = getActiveSegment(state);
  if (!seg) return state;

  const revealedCols = state.revealedCols.slice();
  const lineNum = state.cursorLine;
  const curLineText = state.lines[lineNum - 1] ?? '';
  const curIndent = leadingIndentLen(curLineText);

  if (isRealLineInActiveSegmentTarget(state, lineNum) && revealedCols[lineNum - 1] > curIndent) {
    const nextCol = revealedCols[lineNum - 1] - 1;
    revealedCols[lineNum - 1] = nextCol;
    return {
      ...state,
      revealedCols,
      cursorLine: lineNum,
      cursorCol: nextCol + 1,
      dirty: true,
    };
  }

  if (isRealLineInActiveSegmentTarget(state, lineNum)) {
    revealedCols[lineNum - 1] = 0;
  }

  const prevLn = findPrevRevealedInSegment(state.lines, seg, revealedCols, lineNum - 1);
  if (prevLn === null) {
    const indent = isRealLineInActiveSegmentTarget(state, lineNum) ? curIndent : 0;
    if (isRealLineInActiveSegmentTarget(state, lineNum)) {
      revealedCols[lineNum - 1] = indent;
    }
    return {
      ...state,
      revealedCols,
      cursorLine: lineNum,
      cursorCol: indent + 1,
    };
  }

  const prevIndent = leadingIndentLen(state.lines[prevLn - 1]);
  const newPrevCol = Math.max(prevIndent, revealedCols[prevLn - 1] - 1);
  revealedCols[prevLn - 1] = newPrevCol;

  return {
    ...state,
    revealedCols,
    cursorLine: prevLn,
    cursorCol: newPrevCol + 1,
    dirty: true,
  };
}

export function moveGhostCursorToLine(state: GhostTypingState, realLineNumber: number): GhostTypingState {
  const clamped = Math.max(1, Math.min(state.lines.length, realLineNumber));
  const revealedCols = state.revealedCols.slice();
  const text = state.lines[clamped - 1] ?? '';
  const indent = leadingIndentLen(text);

  if (isRealLineInActiveSegmentTarget(state, clamped) && revealedCols[clamped - 1] < indent) {
    revealedCols[clamped - 1] = indent;
  }

  const col = isRealLineInActiveSegmentTarget(state, clamped)
    ? revealedCols[clamped - 1] + 1
    : indent + 1;

  return {
    ...state,
    revealedCols,
    cursorLine: clamped,
    cursorCol: col,
  };
}

export function revealAllGhost(state: GhostTypingState): GhostTypingState {
  const revealedCols = state.lines.map((line) => line.length);
  return {
    ...state,
    revealedCols,
    dirty: true,
  };
}

export function markGhostFakeSaved(state: GhostTypingState): GhostTypingState {
  return {
    ...state,
    dirty: false,
  };
}

/**
 * Projects the real file into a realistic VS Code + Copilot editor buffer:
 * - All code BEFORE and AFTER the active small segment is normal crisp syntax-highlighted code.
 * - Inside the active segment, typed lines + current line + at most (previewLines - 1) upcoming
 *   Copilot ghost line are shown.
 * - Any remaining unreached lines in the active segment are temporarily omitted so there is NEVER
 *   a giant wall of gray ghost text or empty wasteland; as you type, lines stream in naturally!
 */
export function projectGhostDocument(state: GhostTypingState): GhostProjection {
  const seg = getActiveSegment(state);
  const displayLines: string[] = [];
  const displayToReal: number[] = [];
  const realToDisplay = new Map<number, number>();
  const ghostDecorations: GhostDecorationRange[] = [];

  if (!seg) {
    for (let i = 0; i < state.lines.length; i++) {
      displayLines.push(state.lines[i]);
      displayToReal.push(i + 1);
      realToDisplay.set(i + 1, i + 1);
    }
    return {
      displayText: displayLines.join('\n'),
      displayToReal,
      realToDisplay,
      cursorDisplayLine: Math.max(1, Math.min(state.lines.length, state.cursorLine)),
      cursorDisplayCol: state.cursorCol,
      ghostDecorations: [],
      hiddenRemainingInSegment: 0,
    };
  }

  // Determine the furthest line inside [seg.startLine .. seg.endLine] that has been typed/touched
  let frontierRealLine = seg.startLine;
  if (state.cursorLine >= seg.startLine && state.cursorLine <= seg.endLine) {
    frontierRealLine = state.cursorLine;
  }
  for (let ln = seg.startLine; ln <= seg.endLine; ln++) {
    const text = state.lines[ln - 1] ?? '';
    if (text.trim().length === 0) continue;
    if (seg.targetLines !== null && !seg.targetLines.has(ln)) continue;
    if (state.revealedCols[ln - 1] > leadingIndentLen(text)) {
      frontierRealLine = Math.max(frontierRealLine, ln);
    }
  }

  // Pick at most (previewLines - 1) additional unreached target lines right after frontierRealLine
  // (so total Copilot ghost preview is strictly 1 line or 2 lines!)
  const extraPreviewAllowance = Math.max(0, state.previewLines - 1);
  const visibleGhostPreviewLines = new Set<number>();
  let extraCodeLinesAdded = 0;
  let lastVisibleInSeg = frontierRealLine;

  if (extraPreviewAllowance > 0) {
    for (let ln = frontierRealLine + 1; ln <= seg.endLine; ln++) {
      const text = state.lines[ln - 1] ?? '';
      const isBlank = text.trim().length === 0;
      const isTarget = !isBlank && (seg.targetLines === null || seg.targetLines.has(ln));
      if (isBlank) {
        // Keep at most 1 spacing blank line immediately before the 1 preview line
        if (extraCodeLinesAdded === 0 && ln === frontierRealLine + 1) {
          lastVisibleInSeg = ln;
        }
        continue;
      }
      if (isTarget) {
        visibleGhostPreviewLines.add(ln);
        lastVisibleInSeg = ln;
        extraCodeLinesAdded++;
        if (extraCodeLinesAdded >= extraPreviewAllowance) break;
      } else {
        // Non-target context line inside a diff hunk stays visible if before preview
        lastVisibleInSeg = ln;
      }
    }
  }

  let hiddenRemainingInSegment = 0;

  for (let realLn = 1; realLn <= state.lines.length; realLn++) {
    const text = state.lines[realLn - 1];
    const inSeg = realLn >= seg.startLine && realLn <= seg.endLine;

    if (inSeg && realLn > lastVisibleInSeg) {
      // Hide unreached target lines beyond the 1-2 line Copilot preview window!
      const isBlank = text.trim().length === 0;
      const isTarget = !isBlank && (seg.targetLines === null || seg.targetLines.has(realLn));
      if (isTarget || seg.targetLines === null) {
        if (!isBlank) hiddenRemainingInSegment++;
        continue;
      }
    }

    const dispLn = displayLines.length + 1;
    displayLines.push(text);
    displayToReal.push(realLn);
    realToDisplay.set(realLn, dispLn);

    // Apply Copilot ghost dimming ONLY to unrevealed tail of active/revealed lines OR the 1 preview line
    if (inSeg) {
      const revealed = state.revealedCols[realLn - 1] ?? 0;
      if (text.length > 0 && revealed < text.length) {
        if (realLn === state.cursorLine) {
          const chunkEnd = findNextSemanticChunkEnd(text, revealed);
          ghostDecorations.push({
            startLine: dispLn,
            startCol: revealed + 1,
            endLine: dispLn,
            endCol: chunkEnd + 1,
            isNextChunk: true,
          });
          if (chunkEnd < text.length) {
            ghostDecorations.push({
              startLine: dispLn,
              startCol: chunkEnd + 1,
              endLine: dispLn,
              endCol: text.length + 1,
              isNextChunk: false,
            });
          }
        } else if (realLn < frontierRealLine || visibleGhostPreviewLines.has(realLn)) {
          ghostDecorations.push({
            startLine: dispLn,
            startCol: revealed + 1,
            endLine: dispLn,
            endCol: text.length + 1,
            isNextChunk: false,
          });
        }
      }
    }
  }

  const cursorDisplayLine =
    realToDisplay.get(state.cursorLine) ??
    realToDisplay.get(frontierRealLine) ??
    Math.min(displayLines.length, Math.max(1, state.cursorLine));

  return {
    displayText: displayLines.join('\n'),
    displayToReal,
    realToDisplay,
    cursorDisplayLine,
    cursorDisplayCol: state.cursorCol,
    ghostDecorations,
    hiddenRemainingInSegment,
  };
}

/**
 * Legacy-compatible helper returning the active Copilot ghost decoration ranges (display coordinates).
 */
export function computeGhostDecorations(state: GhostTypingState): GhostDecorationRange[] {
  return projectGhostDocument(state).ghostDecorations;
}

export function computeGhostStats(state: GhostTypingState, now = Date.now()): GhostStats {
  const seg = getActiveSegment(state);
  let totalChars = 0;
  let revealedChars = 0;
  let totalTargetLines = 0;
  let completedTargetLines = 0;

  if (seg) {
    for (let ln = seg.startLine; ln <= seg.endLine; ln++) {
      if (!isRealLineInActiveSegmentTarget(state, ln)) continue;
      const line = state.lines[ln - 1];
      const indent = leadingIndentLen(line);
      const codeLen = Math.max(0, line.length - indent);
      if (codeLen === 0) continue;

      totalTargetLines++;
      totalChars += codeLen;
      const revCode = Math.max(0, Math.min(codeLen, (state.revealedCols[ln - 1] ?? 0) - indent));
      revealedChars += revCode;
      if ((state.revealedCols[ln - 1] ?? 0) >= trailingCodeEnd(line)) {
        completedTargetLines++;
      }
    }
  }

  const percent = totalChars === 0 ? 100 : Math.round((revealedChars / totalChars) * 100);

  const recent = state.keystrokeTimestamps.filter((t) => now - t <= 30_000);
  let wpm = 0;
  if (recent.length >= 2) {
    const spanMs = Math.max(2000, now - recent[0]);
    wpm = Math.min(260, Math.round((recent.length / 5) / (spanMs / 60_000)));
  }

  return {
    totalChars,
    revealedChars,
    percent,
    totalTargetLines,
    completedTargetLines,
    wpm,
    isComplete: totalChars > 0 && revealedChars >= totalChars,
    segmentIndex: state.activeSegmentIndex,
    segmentCount: state.segments.length,
  };
}
