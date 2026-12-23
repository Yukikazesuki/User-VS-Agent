import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  activateNextGhostSegment,
  computeGhostDecorations,
  computeGhostStats,
  createGhostState,
  findNextSemanticChunkEnd,
  markGhostFakeSaved,
  projectGhostDocument,
  selectGhostSegment,
  setCustomGhostRange,
  setGhostPreviewLines,
  stepGhostBackspace,
  stepGhostChar,
  stepGhostEnter,
  stepGhostTabAcceptLine,
  stepGhostTabChunk,
} from '../ghostEngine';
import { parseUnifiedDiff } from '../diffParser';
import {
  extractFileControlFlow,
  findBestCfgNodeForLine,
  findEnclosingFunctionName,
  sanitizeMermaidLabel,
} from '../cfgParser';
import {
  findActiveLinkedNodeForLine,
  linkMermaidToFile,
  parseMermaidNodes,
} from '../mermaidLinker';
import { formatReviewNotesForAi } from '../../utils/repoClient';
import { readDemoFile, getDemoMermaidItems, getDemoDiff } from '../../data/demoWorkspace';
import { resolveSafePath, extractMermaidBlocksFromMarkdown } from '../../../electron/repoService';

describe('Shadow Ghost-Typing Engine (Localized Copilot Preview)', () => {
  it('shows at most 1-2 lines of Ghost Text while keeping surrounding code normal and streams lines in smoothly', () => {
    const code = [
      'int main() {',
      '    int a = 1;',
      '    int b = 2;',
      '    int c = 3;',
      '    int d = 4;',
      '    return a + b + c + d;',
      '}',
    ].join('\n');
    const cfg = extractFileControlFlow('main.c', code);
    let state = createGhostState(code, { functions: cfg.functions, previewLines: 2 });

    // Function signature (line 1) & closing brace (line 7) remain normal syntax-highlighted code!
    expect(state.cursorLine).toBe(2);
    expect(state.cursorCol).toBe(5); // skipped 4-space indent
    expect(state.dirty).toBe(false);

    const initialProj = projectGhostDocument(state);
    // At most 2 Copilot Ghost lines (line 2 + line 3), NOT the entire file!
    expect(initialProj.ghostDecorations.length).toBe(2);
    // Surrounding real lines 1 and 7 are visible right around the 2-line preview (no giant empty void!)
    expect(initialProj.displayToReal).toEqual([1, 2, 3, 7]);
    expect(initialProj.hiddenRemainingInSegment).toBe(3); // lines 4, 5, 6 queued smoothly

    // Switching to 1L preview shows strictly current line ONLY
    const oneLineProj = projectGhostDocument(setGhostPreviewLines(state, 1));
    expect(oneLineProj.ghostDecorations.length).toBe(1);
    expect(oneLineProj.displayToReal).toEqual([1, 2, 7]);

    // Type 3 chars on line 2 ("int")
    state = stepGhostChar(state, 1000);
    state = stepGhostChar(state, 1100);
    state = stepGhostChar(state, 1200);
    expect(state.revealedCols[1]).toBe(7); // 4 indent + 3 chars
    expect(state.cursorCol).toBe(8);
    expect(state.dirty).toBe(true);

    // Backspace reverts 1 char back into ghost state
    state = stepGhostBackspace(state);
    expect(state.revealedCols[1]).toBe(6);
    expect(state.cursorCol).toBe(7);

    // Tab accepts entire line 2, advances to line 3, and streams line 4 in as the new +1 preview line!
    state = stepGhostTabAcceptLine(state, 1300);
    expect(state.revealedCols[1]).toBe(state.lines[1].length);
    expect(state.cursorLine).toBe(3);
    expect(state.cursorCol).toBe(5);
    const afterTabProj = projectGhostDocument(state);
    expect(afterTabProj.displayToReal).toEqual([1, 2, 3, 4, 7]);
    expect(afterTabProj.ghostDecorations.length).toBe(2);

    // Fake save clears dirty flag without changing revealed progress
    state = markGhostFakeSaved(state);
    expect(state.dirty).toBe(false);
    expect(state.revealedCols[1]).toBe(state.lines[1].length);

    // Complete remaining lines in segment via Tab
    state = stepGhostTabAcceptLine(state, 1400);
    state = stepGhostTabAcceptLine(state, 1500);
    state = stepGhostTabAcceptLine(state, 1600);
    state = stepGhostTabAcceptLine(state, 1700);
    const stats = computeGhostStats(state, 1700);
    expect(stats.percent).toBe(100);
    expect(stats.isComplete).toBe(true);
    expect(computeGhostDecorations(state).length).toBe(0);
  });

  it('scopes Diff-only Ghost-Typing to one hunk at a time and hops cleanly between hunks', () => {
    const code = ['line1', '  changedA();', 'line3', 'line4', '  changedB();', 'line6'].join('\n');
    const hunks = [
      { oldStart: 2, oldCount: 1, newStart: 2, newCount: 1, header: '', addedLines: [2] },
      { oldStart: 5, oldCount: 1, newStart: 5, newCount: 1, header: '', addedLines: [5] },
    ];
    let state = createGhostState(code, {
      diffAddedLines: new Set([2, 5]),
      diffHunks: hunks,
      previewLines: 2,
    });

    // Hunk 1 (line 2) is active; untouched lines AND Hunk 2 stay normal until reached
    expect(state.segments.length).toBe(2);
    expect(state.activeSegmentIndex).toBe(0);
    expect(state.cursorLine).toBe(2);
    expect(state.cursorCol).toBe(3);
    expect(computeGhostDecorations(state).length).toBe(1);

    // Finish Hunk 1 with Tab, then Enter hops smoothly into Hunk 2 (line 5)!
    state = stepGhostTabAcceptLine(state, 2000);
    state = stepGhostEnter(state, 2100);
    expect(state.activeSegmentIndex).toBe(1);
    expect(state.cursorLine).toBe(5);
    expect(state.cursorCol).toBe(3);

    // Finish Hunk 2
    state = stepGhostTabAcceptLine(state, 2200);
    expect(computeGhostStats(state, 2200).percent).toBe(100);

    // Manual Next Segment wraps cleanly
    const wrapped = activateNextGhostSegment(state);
    expect(wrapped.activeSegmentIndex).toBe(0);
  });

  it('supports custom user-selected line range while keeping code before and after normal', () => {
    const code = Array.from({ length: 12 }, (_, i) => `int v${i + 1} = ${i + 1};`).join('\n');
    let state = createGhostState(code, { previewLines: 2 });

    // User selects lines 5..8 specifically
    state = setCustomGhostRange(state, 5, 8);
    const seg = state.segments[state.activeSegmentIndex];
    expect(seg.startLine).toBe(5);
    expect(seg.endLine).toBe(8);
    expect(seg.label).toContain('L5-L8');
    expect(state.cursorLine).toBe(5);

    const proj = projectGhostDocument(state);
    // Lines 1..4 and 9..12 are normal visible code; lines 5..6 are the 2-line Copilot preview; lines 7..8 wait smoothly
    expect(proj.displayToReal).toEqual([1, 2, 3, 4, 5, 6, 9, 10, 11, 12]);
    expect(proj.ghostDecorations.length).toBe(2);

    // Switching back to segment 0 via dropdown works cleanly
    state = selectGhostSegment(state, 0);
    expect(state.activeSegmentIndex).toBe(0);
  });

  it('accepts natural Copilot/Codex semantic sub-line chunks on Tab rather than whole long lines', () => {
    const longLine = '    float snr_db = 10.0f * log10f((best_val + 1e-6f) / (noise + 1e-6f));';
    const nextLine = '    if (snr_db < threshold_db) return -1.0f;';
    const code = `${longLine}\n${nextLine}`;
    let state = createGhostState(code, { previewLines: 2 });

    // First chunk stops partway through the long expression (around assignment / call boundary)
    const firstChunkEnd = findNextSemanticChunkEnd(longLine, 4);
    expect(firstChunkEnd).toBeGreaterThan(10);
    expect(firstChunkEnd).toBeLessThan(longLine.length);

    // Visual projection marks immediate next Tab chunk separately from remaining ghost tail
    const proj = projectGhostDocument(state);
    expect(proj.ghostDecorations.some((d) => d.isNextChunk)).toBe(true);
    expect(proj.ghostDecorations.some((d) => d.startLine === 1 && !d.isNextChunk)).toBe(true);

    // First Tab reveals ONLY the first semantic chunk and stays on line 1
    state = stepGhostTabChunk(state, 3000);
    expect(state.cursorLine).toBe(1);
    expect(state.revealedCols[0]).toBe(firstChunkEnd);
    expect(state.revealedCols[0]).toBeLessThan(longLine.length);

    // Keep pressing Tab until line 1 finishes (multiple small bursts, not 1 giant jump)
    let taps = 1;
    while (state.revealedCols[0] < longLine.length && taps < 10) {
      state = stepGhostTabChunk(state, 3000 + taps * 100);
      taps++;
    }
    expect(taps).toBeGreaterThanOrEqual(3);
    expect(state.revealedCols[0]).toBe(longLine.length);

    // Next Tab hops cleanly into line 2 and accepts its first chunk
    state = stepGhostTabChunk(state, 4000);
    expect(state.cursorLine).toBe(2);
    expect(state.revealedCols[1]).toBeGreaterThan(4);
  });
});

describe('Unified Diff Parser', () => {
  it('extracts added lines and inline deleted blocks accurately', () => {
    const demoDiff = getDemoDiff('src/job_scheduler.c');
    const parsed = parseUnifiedDiff(demoDiff.diffText);

    expect(parsed.totalAdded).toBe(3);
    expect(parsed.totalDeleted).toBe(3);
    expect(parsed.addedLines.has(29)).toBe(true);
    expect(parsed.addedLines.has(48)).toBe(true);
    expect(parsed.deletedBlocks.length).toBe(3);
    expect(parsed.deletedBlocks[0].lines[0]).toContain('for (int slot = 0');
  });
});

describe('C/C++ & Python CFG Parser', () => {
  it('extracts C functions, if/for/switch/return CFG nodes, and maps lines bidirectionally', () => {
    const cFile = readDemoFile('src/job_scheduler.c');
    const cfg = extractFileControlFlow('src/job_scheduler.c', cFile.content);

    expect(cfg.supported).toBe(true);
    expect(cfg.language).toBe('c');
    expect(cfg.functions.map((f) => f.name)).toEqual([
      'compute_baseline_score',
      'select_best_job_score',
      'scheduler_step_state_machine',
    ]);
    expect(cfg.overview).not.toBeNull();

    const smFn = cfg.functions[2];
    expect(smFn.mermaidCode).toContain('flowchart TD');
    expect(smFn.mermaidCode).toContain('switch (ctx-›state)');
    expect(smFn.nodes.some((n) => n.kind === 'switch')).toBe(true);
    expect(smFn.nodes.some((n) => n.kind === 'return')).toBe(true);

    const activeNode = findBestCfgNodeForLine(smFn.nodes, smFn.startLine + 6);
    expect(activeNode).not.toBeNull();
    expect(findEnclosingFunctionName(cfg, smFn.startLine + 6)).toBe(
      'scheduler_step_state_machine',
    );
  });

  it('extracts Python class methods and if/elif/else + for + try/except CFG', () => {
    const pyFile = readDemoFile('scripts/metrics_analyzer.py');
    const cfg = extractFileControlFlow('scripts/metrics_analyzer.py', pyFile.content);

    expect(cfg.supported).toBe(true);
    expect(cfg.language).toBe('python');
    expect(cfg.functions.map((f) => f.name)).toEqual([
      'MetricsAnalyzer.__init__',
      'MetricsAnalyzer.filter_metric',
      'MetricsAnalyzer.compute_median_latency',
    ]);

    const smoothFn = cfg.functions[2];
    expect(smoothFn.nodes.some((n) => n.kind === 'loop')).toBe(true);
    expect(smoothFn.nodes.some((n) => n.kind === 'try')).toBe(true);
    expect(smoothFn.nodes.some((n) => n.kind === 'return')).toBe(true);
  });

  it('sanitizes tricky C++ characters safely for Mermaid labels', () => {
    const safe = sanitizeMermaidLabel('std::vector<int> v = arr[i] | "a#b";');
    expect(safe).not.toContain('"');
    expect(safe).not.toContain('<');
    expect(safe).not.toContain('>');
    expect(safe).not.toContain('[');
    expect(safe).not.toContain('|');
    expect(safe).not.toContain(';');
  });
});

describe('Repo Mermaid Scanner & Code Linker', () => {
  it('extracts fenced mermaid blocks from markdown and links nodes to C symbols', () => {
    const mdFile = readDemoFile('docs/architecture.md');
    const blocks = extractMermaidBlocksFromMarkdown('docs/architecture.md', mdFile.content);
    expect(blocks.length).toBe(2);
    expect(blocks[0].title).toBe('Scheduler State Machine');

    const cFile = readDemoFile('src/job_scheduler.c');
    const items = getDemoMermaidItems();
    const parsedNodes = parseMermaidNodes(items[0].code);
    expect(parsedNodes.length).toBeGreaterThanOrEqual(6);

    const links = linkMermaidToFile(items[0].code, cFile.content);
    expect(links.S0?.matchedSymbol).toBe('STATE_IDLE');
    expect(links.S3?.lineNumber).toBeGreaterThan(10);

    const tracked = findActiveLinkedNodeForLine(links, links.S3.lineNumber + 1);
    expect(tracked?.nodeId).toBe('S3');
  });

  it('formats structured review notes cleanly for AI agents', () => {
    const md = formatReviewNotesForAi('demo-repo', [
      {
        id: '1',
        repoRoot: '/demo',
        relPath: 'src/job_scheduler.c',
        lineNumber: 48,
        functionName: 'select_best_job_score',
        tag: 'Bug',
        comment: 'Check edge threshold when gain_ratio equals min_score',
        codeSnippet: '> 48 | if (gain_ratio < min_score) {',
        createdAt: Date.now(),
      },
    ]);
    expect(md).toContain('`src/job_scheduler.c:48`');
    expect(md).toContain('`select_best_job_score`');
    expect(md).toContain('[Bug]');
    expect(md).toContain('```c');
  });
});

describe('Physical Read-Only Security Guardrails', () => {
  it('blocks path traversal outside repository root', () => {
    expect(() => resolveSafePath('D:/repo', '../secret.txt')).toThrow(/escapes repository root/i);
    expect(resolveSafePath('D:/repo', 'src/main.c')).toContain('main.c');
  });

  it('guarantees Electron backend contains zero write filesystem APIs and uses --no-optional-locks', () => {
    const repoServiceSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../electron/repoService.ts'),
      'utf8',
    );
    const mainSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../electron/main.ts'),
      'utf8',
    );

    const forbiddenApis = [
      'writeFile',
      'appendFile',
      'unlink',
      'rm(',
      'rmdir',
      'mkdir',
      'rename(',
      'copyFile',
      'createWriteStream',
    ];
    for (const api of forbiddenApis) {
      expect(repoServiceSrc).not.toContain(api);
      expect(mainSrc).not.toContain(api);
    }
    expect(repoServiceSrc).toContain('--no-optional-locks');
  });
});
