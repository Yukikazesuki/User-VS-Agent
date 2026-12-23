export type CfgNodeKind =
  | 'start'
  | 'end'
  | 'branch'
  | 'loop'
  | 'switch'
  | 'try'
  | 'return'
  | 'action'
  | 'function';

export interface CfgNodeMeta {
  id: string;
  label: string;
  startLine: number;
  endLine: number;
  kind: CfgNodeKind;
}

export interface FunctionCfg {
  id: string;
  name: string;
  signature: string;
  startLine: number;
  endLine: number;
  mermaidCode: string;
  nodes: CfgNodeMeta[];
}

export interface FileCfgResult {
  language: 'c' | 'cpp' | 'python' | 'js' | 'other';
  supported: boolean;
  functions: FunctionCfg[];
  overview: FunctionCfg | null;
}

export function sanitizeMermaidLabel(raw: string, maxLen = 46): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  const truncated = collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed;
  return truncated
    .replace(/\\/g, '/')
    .replace(/"/g, "'")
    .replace(/`/g, "'")
    .replace(/\|/g, '¦')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/\[/g, '❨')
    .replace(/\]/g, '❩')
    .replace(/\{/g, '❴')
    .replace(/\}/g, '❵')
    .replace(/#/g, '＃')
    .replace(/;/g, '；')
    .replace(/&/g, '＆');
}

export function detectCfgLanguage(relPath: string): FileCfgResult['language'] {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.c') || lower.endsWith('.h')) return 'c';
  if (
    lower.endsWith('.cpp') ||
    lower.endsWith('.cc') ||
    lower.endsWith('.cxx') ||
    lower.endsWith('.hpp') ||
    lower.endsWith('.hh') ||
    lower.endsWith('.hxx')
  ) {
    return 'cpp';
  }
  if (lower.endsWith('.py') || lower.endsWith('.pyw')) return 'python';
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx')
  ) {
    return 'js';
  }
  return 'other';
}

/* ============================================================================
 * Graph Builder Helper
 * ========================================================================== */

interface EdgeSpec {
  from: string;
  to: string;
  label?: string;
}

class MermaidFlowBuilder {
  private seq = 0;
  readonly nodes: CfgNodeMeta[] = [];
  private readonly edges: EdgeSpec[] = [];

  addNode(label: string, startLine: number, endLine: number, kind: CfgNodeKind): string {
    this.seq++;
    const id = `N${this.seq}`;
    this.nodes.push({
      id,
      label: sanitizeMermaidLabel(label),
      startLine,
      endLine: Math.max(startLine, endLine),
      kind,
    });
    return id;
  }

  addEdge(from: string, to: string, label?: string): void {
    if (!from || !to) return;
    const exists = this.edges.some((e) => e.from === from && e.to === to && e.label === label);
    if (!exists) {
      this.edges.push({
        from,
        to,
        label: label ? sanitizeMermaidLabel(label, 24) : undefined,
      });
    }
  }

  toMermaid(): string {
    const lines: string[] = ['flowchart TD'];

    for (const node of this.nodes) {
      const text = node.label || node.id;
      const lineTag =
        node.startLine === node.endLine
          ? `L${node.startLine}`
          : `L${node.startLine}-L${node.endLine}`;
      const fullLabel = `${text} (${lineTag})`;

      switch (node.kind) {
        case 'start':
        case 'end':
          lines.push(`  ${node.id}(["${fullLabel}"])`);
          break;
        case 'branch':
        case 'loop':
        case 'switch':
          lines.push(`  ${node.id}{"${fullLabel}"}`);
          break;
        case 'return':
          lines.push(`  ${node.id}[/"${fullLabel}"/]`);
          break;
        case 'try':
          lines.push(`  ${node.id}[["${fullLabel}"]]`);
          break;
        default:
          lines.push(`  ${node.id}["${fullLabel}"]`);
          break;
      }
    }

    for (const edge of this.edges) {
      if (edge.label) {
        lines.push(`  ${edge.from} -->|"${edge.label}"| ${edge.to}`);
      } else {
        lines.push(`  ${edge.from} --> ${edge.to}`);
      }
    }

    // VS Code Dark+ harmonious node class styling
    lines.push('  classDef startEnd fill:#1e3a5f,stroke:#3794ff,color:#e6edf3,stroke-width:1.5px;');
    lines.push('  classDef decision fill:#3a2e1f,stroke:#d7ba7d,color:#f3e5c0,stroke-width:1.5px;');
    lines.push('  classDef loopNode fill:#2b2342,stroke:#c586c0,color:#ead9f7,stroke-width:1.5px;');
    lines.push('  classDef retNode fill:#1e3828,stroke:#4ec9b0,color:#d4f5ec,stroke-width:1.5px;');
    lines.push('  classDef tryNode fill:#3e2328,stroke:#f48771,color:#fbdad3,stroke-width:1.5px;');
    lines.push('  classDef actNode fill:#252526,stroke:#4e4e52,color:#d4d4d4,stroke-width:1px;');

    for (const node of this.nodes) {
      if (node.kind === 'start' || node.kind === 'end') {
        lines.push(`  class ${node.id} startEnd;`);
      } else if (node.kind === 'branch' || node.kind === 'switch') {
        lines.push(`  class ${node.id} decision;`);
      } else if (node.kind === 'loop') {
        lines.push(`  class ${node.id} loopNode;`);
      } else if (node.kind === 'return') {
        lines.push(`  class ${node.id} retNode;`);
      } else if (node.kind === 'try') {
        lines.push(`  class ${node.id} tryNode;`);
      } else {
        lines.push(`  class ${node.id} actNode;`);
      }
    }

    return lines.join('\n');
  }
}

/* ============================================================================
 * C / C++ / JS Brace-Language Control Flow Parser
 * ========================================================================== */

interface CStmt {
  kind: 'action' | 'if' | 'loop' | 'switch' | 'try' | 'return' | 'jump';
  text: string;
  startLine: number;
  endLine: number;
  branches?: Array<{ label: string; stmts: CStmt[]; startLine: number; endLine: number }>;
  body?: CStmt[];
}

/**
 * Replaces comments and string literal interiors with spaces while keeping newlines
 * untouched so byte offsets map 1:1 to original source and 1-based line numbers.
 */
function maskCLikeSource(src: string): string {
  const out = src.split('');
  const n = src.length;
  let i = 0;

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n && src[i] !== '\n') {
        out[i] = ' ';
        i++;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n) {
        if (src[i] === '*' && src[i + 1] === '/') {
          out[i] = ' ';
          out[i + 1] = ' ';
          i += 2;
          break;
        }
        if (src[i] !== '\n') out[i] = ' ';
        i++;
      }
      continue;
    }

    // String or char literal
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          if (src[i] !== '\n') out[i] = ' ';
          if (src[i + 1] !== '\n') out[i + 1] = ' ';
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          break;
        }
        if (src[i] !== '\n') out[i] = ' ';
        i++;
      }
      continue;
    }

    i++;
  }

  return out.join('');
}

function buildLineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(1, hi + 1);
}

function findMatchingDelim(masked: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    if (masked[i] === openCh) depth++;
    else if (masked[i] === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return masked.length - 1;
}

function skipWs(s: string, pos: number, end: number): number {
  let i = pos;
  while (i < end && /\s/.test(s[i])) i++;
  return i;
}

function readWord(s: string, pos: number, end: number): { word: string; nextPos: number } {
  let i = pos;
  while (i < end && /[A-Za-z0-9_$]/.test(s[i])) i++;
  return { word: s.slice(pos, i), nextPos: i };
}

function parseSingleOrBlockC(
  raw: string,
  masked: string,
  lineStarts: number[],
  pos: number,
  end: number,
): { stmts: CStmt[]; nextPos: number } {
  const i = skipWs(masked, pos, end);
  if (i >= end) return { stmts: [], nextPos: end };

  if (masked[i] === '{') {
    const close = findMatchingDelim(masked, i, '{', '}');
    const stmts = parseCBlock(raw, masked, lineStarts, i + 1, Math.min(close, end));
    return { stmts, nextPos: Math.min(close + 1, end) };
  }

  // Single statement up to ';' or nested control flow
  const single = parseOneCStatement(raw, masked, lineStarts, i, end);
  if (!single) return { stmts: [], nextPos: end };
  return { stmts: [single.stmt], nextPos: single.nextPos };
}

function findStatementEnd(masked: string, pos: number, end: number): number {
  let parenDepth = 0;
  let braceDepth = 0;
  for (let i = pos; i < end; i++) {
    const ch = masked[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '{') braceDepth++;
    else if (ch === '}' && braceDepth > 0) braceDepth--;
    else if (ch === ';' && parenDepth === 0 && braceDepth === 0) {
      return i + 1;
    }
  }
  return end;
}

function parseSwitchCases(
  raw: string,
  masked: string,
  lineStarts: number[],
  start: number,
  end: number,
): Array<{ label: string; stmts: CStmt[]; startLine: number; endLine: number }> {
  const branches: Array<{ label: string; stmts: CStmt[]; startLine: number; endLine: number }> = [];
  let i = start;

  // Find top-level `case ...:` or `default:` markers inside switch body
  const markers: Array<{ label: string; headerStart: number; bodyStart: number }> = [];
  let depth = 0;

  while (i < end) {
    const ch = masked[i];
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (depth > 0) depth--;
      i++;
      continue;
    }
    if (depth === 0 && /[A-Za-z_]/.test(ch)) {
      const { word, nextPos } = readWord(masked, i, end);
      if (word === 'case' || word === 'default') {
        const colonIdx = masked.indexOf(':', nextPos);
        if (colonIdx !== -1 && colonIdx < end) {
          const labelRaw = raw.slice(i, colonIdx).replace(/\s+/g, ' ').trim();
          markers.push({
            label: labelRaw,
            headerStart: i,
            bodyStart: colonIdx + 1,
          });
          i = colonIdx + 1;
          continue;
        }
      }
      i = nextPos;
      continue;
    }
    i++;
  }

  for (let m = 0; m < markers.length; m++) {
    const cur = markers[m];
    const segEnd = m + 1 < markers.length ? markers[m + 1].headerStart : end;
    const stmts = parseCBlock(raw, masked, lineStarts, cur.bodyStart, segEnd);
    branches.push({
      label: cur.label,
      stmts,
      startLine: offsetToLine(lineStarts, cur.headerStart),
      endLine: offsetToLine(lineStarts, Math.max(cur.bodyStart, segEnd - 1)),
    });
  }

  return branches;
}

function parseOneCStatement(
  raw: string,
  masked: string,
  lineStarts: number[],
  pos: number,
  end: number,
): { stmt: CStmt; nextPos: number } | null {
  let i = skipWs(masked, pos, end);
  while (i < end && (masked[i] === ';' || masked[i] === '#')) {
    if (masked[i] === '#') {
      // Skip preprocessor line (including backslash continuations)
      while (i < end) {
        const nl = masked.indexOf('\n', i);
        if (nl === -1 || nl >= end) {
          i = end;
          break;
        }
        const beforeNl = masked.slice(i, nl).trimEnd();
        i = nl + 1;
        if (!beforeNl.endsWith('\\')) break;
      }
    } else {
      i++;
    }
    i = skipWs(masked, i, end);
  }
  if (i >= end) return null;

  const startOffset = i;
  const startLine = offsetToLine(lineStarts, startOffset);

  if (masked[i] === '{') {
    const close = findMatchingDelim(masked, i, '{', '}');
    const inner = parseCBlock(raw, masked, lineStarts, i + 1, Math.min(close, end));
    const endPos = Math.min(close + 1, end);
    return {
      stmt: {
        kind: 'action',
        text: inner[0]?.text ?? '{ block }',
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, endPos - 1)),
        body: inner,
      },
      nextPos: endPos,
    };
  }

  const { word, nextPos } = readWord(masked, i, end);

  if (word === 'if') {
    const pOpen = skipWs(masked, nextPos, end);
    if (masked[pOpen] === '(') {
      const pClose = findMatchingDelim(masked, pOpen, '(', ')');
      const cond = raw.slice(pOpen + 1, pClose).replace(/\s+/g, ' ').trim();
      const thenPart = parseSingleOrBlockC(raw, masked, lineStarts, pClose + 1, end);
      const branches: NonNullable<CStmt['branches']> = [
        {
          label: 'True',
          stmts: thenPart.stmts,
          startLine: offsetToLine(lineStarts, pOpen),
          endLine: offsetToLine(lineStarts, Math.max(pClose, thenPart.nextPos - 1)),
        },
      ];

      let curPos = thenPart.nextPos;
      // Check else / else if chain
      while (curPos < end) {
        const ws = skipWs(masked, curPos, end);
        const elseToken = readWord(masked, ws, end);
        if (elseToken.word !== 'else') break;
        const afterElse = skipWs(masked, elseToken.nextPos, end);
        const maybeIf = readWord(masked, afterElse, end);
        if (maybeIf.word === 'if') {
          const epOpen = skipWs(masked, maybeIf.nextPos, end);
          if (masked[epOpen] === '(') {
            const epClose = findMatchingDelim(masked, epOpen, '(', ')');
            const eCond = raw.slice(epOpen + 1, epClose).replace(/\s+/g, ' ').trim();
            const eBody = parseSingleOrBlockC(raw, masked, lineStarts, epClose + 1, end);
            branches.push({
              label: `elif: ${eCond}`,
              stmts: eBody.stmts,
              startLine: offsetToLine(lineStarts, afterElse),
              endLine: offsetToLine(lineStarts, Math.max(epClose, eBody.nextPos - 1)),
            });
            curPos = eBody.nextPos;
            continue;
          }
        }
        const elseBody = parseSingleOrBlockC(raw, masked, lineStarts, afterElse, end);
        branches.push({
          label: 'False / else',
          stmts: elseBody.stmts,
          startLine: offsetToLine(lineStarts, ws),
          endLine: offsetToLine(lineStarts, Math.max(ws, elseBody.nextPos - 1)),
        });
        curPos = elseBody.nextPos;
        break;
      }

      return {
        stmt: {
          kind: 'if',
          text: `if (${cond})`,
          startLine,
          endLine: offsetToLine(lineStarts, Math.max(startOffset, curPos - 1)),
          branches,
        },
        nextPos: curPos,
      };
    }
  }

  if (word === 'for' || word === 'while') {
    const pOpen = skipWs(masked, nextPos, end);
    if (masked[pOpen] === '(') {
      const pClose = findMatchingDelim(masked, pOpen, '(', ')');
      const cond = raw.slice(pOpen + 1, pClose).replace(/\s+/g, ' ').trim();
      const bodyPart = parseSingleOrBlockC(raw, masked, lineStarts, pClose + 1, end);
      return {
        stmt: {
          kind: 'loop',
          text: `${word} (${cond})`,
          startLine,
          endLine: offsetToLine(lineStarts, Math.max(startOffset, bodyPart.nextPos - 1)),
          body: bodyPart.stmts,
        },
        nextPos: bodyPart.nextPos,
      };
    }
  }

  if (word === 'do') {
    const bodyPart = parseSingleOrBlockC(raw, masked, lineStarts, nextPos, end);
    let curPos = skipWs(masked, bodyPart.nextPos, end);
    let cond = '';
    const whileTok = readWord(masked, curPos, end);
    if (whileTok.word === 'while') {
      const pOpen = skipWs(masked, whileTok.nextPos, end);
      if (masked[pOpen] === '(') {
        const pClose = findMatchingDelim(masked, pOpen, '(', ')');
        cond = raw.slice(pOpen + 1, pClose).replace(/\s+/g, ' ').trim();
        curPos = findStatementEnd(masked, pClose + 1, end);
      }
    }
    return {
      stmt: {
        kind: 'loop',
        text: `do ... while (${cond})`,
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, curPos - 1)),
        body: bodyPart.stmts,
      },
      nextPos: curPos,
    };
  }

  if (word === 'switch') {
    const pOpen = skipWs(masked, nextPos, end);
    if (masked[pOpen] === '(') {
      const pClose = findMatchingDelim(masked, pOpen, '(', ')');
      const expr = raw.slice(pOpen + 1, pClose).replace(/\s+/g, ' ').trim();
      const bOpen = skipWs(masked, pClose + 1, end);
      if (masked[bOpen] === '{') {
        const bClose = findMatchingDelim(masked, bOpen, '{', '}');
        const cases = parseSwitchCases(raw, masked, lineStarts, bOpen + 1, Math.min(bClose, end));
        const endPos = Math.min(bClose + 1, end);
        return {
          stmt: {
            kind: 'switch',
            text: `switch (${expr})`,
            startLine,
            endLine: offsetToLine(lineStarts, Math.max(startOffset, endPos - 1)),
            branches: cases,
          },
          nextPos: endPos,
        };
      }
    }
  }

  if (word === 'try') {
    const tryBody = parseSingleOrBlockC(raw, masked, lineStarts, nextPos, end);
    const branches: NonNullable<CStmt['branches']> = [
      {
        label: 'try',
        stmts: tryBody.stmts,
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, tryBody.nextPos - 1)),
      },
    ];
    let curPos = tryBody.nextPos;
    while (curPos < end) {
      const ws = skipWs(masked, curPos, end);
      const tok = readWord(masked, ws, end);
      if (tok.word === 'catch') {
        let afterCatch = skipWs(masked, tok.nextPos, end);
        let catchHeader = 'catch';
        if (masked[afterCatch] === '(') {
          const pClose = findMatchingDelim(masked, afterCatch, '(', ')');
          catchHeader = `catch (${raw.slice(afterCatch + 1, pClose).replace(/\s+/g, ' ').trim()})`;
          afterCatch = pClose + 1;
        }
        const cBody = parseSingleOrBlockC(raw, masked, lineStarts, afterCatch, end);
        branches.push({
          label: catchHeader,
          stmts: cBody.stmts,
          startLine: offsetToLine(lineStarts, ws),
          endLine: offsetToLine(lineStarts, Math.max(ws, cBody.nextPos - 1)),
        });
        curPos = cBody.nextPos;
      } else if (tok.word === 'finally') {
        const fBody = parseSingleOrBlockC(raw, masked, lineStarts, tok.nextPos, end);
        branches.push({
          label: 'finally',
          stmts: fBody.stmts,
          startLine: offsetToLine(lineStarts, ws),
          endLine: offsetToLine(lineStarts, Math.max(ws, fBody.nextPos - 1)),
        });
        curPos = fBody.nextPos;
      } else {
        break;
      }
    }
    return {
      stmt: {
        kind: 'try',
        text: 'try / catch',
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, curPos - 1)),
        branches,
      },
      nextPos: curPos,
    };
  }

  if (word === 'return' || word === 'throw') {
    const stmtEnd = findStatementEnd(masked, i, end);
    const text = raw.slice(i, stmtEnd).replace(/\s+/g, ' ').trim();
    return {
      stmt: {
        kind: 'return',
        text,
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, stmtEnd - 1)),
      },
      nextPos: stmtEnd,
    };
  }

  if (word === 'break' || word === 'continue' || word === 'goto') {
    const stmtEnd = findStatementEnd(masked, i, end);
    const text = raw.slice(i, stmtEnd).replace(/\s+/g, ' ').trim();
    return {
      stmt: {
        kind: 'jump',
        text,
        startLine,
        endLine: offsetToLine(lineStarts, Math.max(startOffset, stmtEnd - 1)),
      },
      nextPos: stmtEnd,
    };
  }

  const stmtEnd = findStatementEnd(masked, i, end);
  const text = raw.slice(i, stmtEnd).replace(/\s+/g, ' ').trim();
  return {
    stmt: {
      kind: 'action',
      text,
      startLine,
      endLine: offsetToLine(lineStarts, Math.max(startOffset, stmtEnd - 1)),
    },
    nextPos: Math.max(stmtEnd, i + 1),
  };
}

function parseCBlock(
  raw: string,
  masked: string,
  lineStarts: number[],
  start: number,
  end: number,
): CStmt[] {
  const stmts: CStmt[] = [];
  let pos = start;
  let guard = 0;
  while (pos < end && guard < 2000) {
    guard++;
    const res = parseOneCStatement(raw, masked, lineStarts, pos, end);
    if (!res) break;
    stmts.push(res.stmt);
    if (res.nextPos <= pos) break;
    pos = res.nextPos;
  }
  return stmts;
}

const CONTROL_KEYWORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'sizeof',
  'typeof',
  'decltype',
  'namespace',
  'struct',
  'class',
  'enum',
  'union',
  'typedef',
]);

interface ExtractedFunctionSpan {
  name: string;
  signature: string;
  startLine: number;
  endLine: number;
  bodyStart: number;
  bodyEnd: number;
}

function extractCLikeFunctions(
  raw: string,
  masked: string,
  lineStarts: number[],
): ExtractedFunctionSpan[] {
  const funcs: ExtractedFunctionSpan[] = [];
  const fnRe =
    /(?:^|[;{}\n])[ \t]*([A-Za-z_~][A-Za-z0-9_:*&<>\s]*?)\s*\(([^;{}]*)\)\s*(?:const\b\s*)?(?:noexcept\b(?:\([^)]*\))?\s*)?(?:override\b\s*)?(?:final\b\s*)?(?:->[^{;]+)?\{/gm;

  let match: RegExpExecArray | null;
  while ((match = fnRe.exec(masked)) !== null) {
    const headerPart = match[1].trim();
    if (!headerPart || headerPart.startsWith('#')) continue;

    // Extract last identifier (possibly Class::method or ~Destructor)
    const nameMatch = headerPart.match(/([A-Za-z_~][A-Za-z0-9_]*(?:::[A-Za-z_~][A-Za-z0-9_]*)?)\s*$/);
    if (!nameMatch) continue;
    const fnName = nameMatch[1];
    const bareName = fnName.split('::').pop() ?? fnName;
    if (CONTROL_KEYWORDS.has(bareName)) continue;

    const openBraceIdx = match.index + match[0].length - 1;
    const closeBraceIdx = findMatchingDelim(masked, openBraceIdx, '{', '}');
    if (closeBraceIdx <= openBraceIdx) continue;

    // Skip if nested inside an already-captured function (e.g., lambdas / local blocks)
    if (funcs.some((f) => openBraceIdx > f.bodyStart && openBraceIdx < f.bodyEnd)) {
      continue;
    }

    const headerStartIdx = match.index + (match[0].search(/[^\s;{}]/));
    const startLine = offsetToLine(lineStarts, Math.max(0, headerStartIdx));
    const endLine = offsetToLine(lineStarts, closeBraceIdx);
    const sigRaw = raw.slice(Math.max(0, headerStartIdx), openBraceIdx).replace(/\s+/g, ' ').trim();

    funcs.push({
      name: fnName,
      signature: sigRaw,
      startLine,
      endLine,
      bodyStart: openBraceIdx + 1,
      bodyEnd: closeBraceIdx,
    });

    fnRe.lastIndex = closeBraceIdx + 1;
  }

  return funcs;
}

/* ============================================================================
 * Python Indentation-Aware Control Flow Parser
 * ========================================================================== */

interface PyLine {
  lineNum: number;
  indent: number;
  trimmed: string;
}

function stripPythonCommentsAndDocstrings(raw: string): PyLine[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const result: PyLine[] = [];
  let tripleQuote: '"""' | "'''" | null = null;

  for (let i = 0; i < lines.length; i++) {
    const orig = lines[i];
    let cleaned = '';
    let inSingle = false;
    let inDouble = false;
    let j = 0;

    while (j < orig.length) {
      if (tripleQuote) {
        if (orig.startsWith(tripleQuote, j)) {
          tripleQuote = null;
          j += 3;
          continue;
        }
        j++;
        continue;
      }

      const ch = orig[j];
      if (!inSingle && !inDouble) {
        if (orig.startsWith('"""', j)) {
          tripleQuote = '"""';
          cleaned += '""';
          j += 3;
          continue;
        }
        if (orig.startsWith("'''", j)) {
          tripleQuote = "'''";
          cleaned += "''";
          j += 3;
          continue;
        }
        if (ch === '#') {
          break;
        }
        if (ch === '"') inDouble = true;
        else if (ch === "'") inSingle = true;
        cleaned += ch;
        j++;
      } else {
        if (ch === '\\' && j + 1 < orig.length) {
          cleaned += ch + orig[j + 1];
          j += 2;
          continue;
        }
        if (inDouble && ch === '"') inDouble = false;
        if (inSingle && ch === "'") inSingle = false;
        cleaned += ch;
        j++;
      }
    }

    const trimmed = cleaned.trim();
    if (!trimmed) continue;

    // Count indentation (tabs as 4 spaces)
    let indent = 0;
    for (let k = 0; k < orig.length; k++) {
      if (orig[k] === ' ') indent++;
      else if (orig[k] === '\t') indent += 4;
      else break;
    }

    result.push({
      lineNum: i + 1,
      indent,
      trimmed,
    });
  }

  return result;
}

function collectPythonHeader(pyLines: PyLine[], idx: number): { header: string; endIdx: number } {
  let text = pyLines[idx].trimmed;
  let cur = idx;
  let parenDepth = 0;
  const updateDepth = (s: string) => {
    for (const c of s) {
      if (c === '(' || c === '[' || c === '{') parenDepth++;
      else if (c === ')' || c === ']' || c === '}') parenDepth--;
    }
  };
  updateDepth(text);

  while (cur + 1 < pyLines.length && (parenDepth > 0 || !text.endsWith(':'))) {
    if (text.endsWith(':') && parenDepth <= 0) break;
    if (parenDepth <= 0 && !text.endsWith('\\')) break;
    cur++;
    text += ' ' + pyLines[cur].trimmed;
    updateDepth(pyLines[cur].trimmed);
  }
  return { header: text.replace(/\s+/g, ' ').trim(), endIdx: cur };
}

function slicePythonIndentedBlock(
  pyLines: PyLine[],
  startIdx: number,
  parentIndent: number,
): { bodyLines: PyLine[]; nextIdx: number } {
  const bodyLines: PyLine[] = [];
  let i = startIdx;
  while (i < pyLines.length && pyLines[i].indent > parentIndent) {
    bodyLines.push(pyLines[i]);
    i++;
  }
  return { bodyLines, nextIdx: i };
}

function parsePythonStmts(pyLines: PyLine[]): CStmt[] {
  const stmts: CStmt[] = [];
  let i = 0;

  while (i < pyLines.length) {
    const cur = pyLines[i];
    const text = cur.trimmed;

    if (/^if\b/.test(text)) {
      const { header, endIdx } = collectPythonHeader(pyLines, i);
      const cond = header.replace(/^if\s+/, '').replace(/:$/, '').trim();
      const firstBody = slicePythonIndentedBlock(pyLines, endIdx + 1, cur.indent);
      const branches: NonNullable<CStmt['branches']> = [
        {
          label: 'True',
          stmts: parsePythonStmts(firstBody.bodyLines),
          startLine: cur.lineNum,
          endLine: firstBody.bodyLines.at(-1)?.lineNum ?? pyLines[endIdx].lineNum,
        },
      ];

      let nextIdx = firstBody.nextIdx;
      while (nextIdx < pyLines.length && pyLines[nextIdx].indent === cur.indent) {
        const nextLine = pyLines[nextIdx];
        if (/^elif\b/.test(nextLine.trimmed)) {
          const elifHdr = collectPythonHeader(pyLines, nextIdx);
          const elifCond = elifHdr.header.replace(/^elif\s+/, '').replace(/:$/, '').trim();
          const eBody = slicePythonIndentedBlock(pyLines, elifHdr.endIdx + 1, cur.indent);
          branches.push({
            label: `elif: ${elifCond}`,
            stmts: parsePythonStmts(eBody.bodyLines),
            startLine: nextLine.lineNum,
            endLine: eBody.bodyLines.at(-1)?.lineNum ?? pyLines[elifHdr.endIdx].lineNum,
          });
          nextIdx = eBody.nextIdx;
        } else if (/^else\s*:/.test(nextLine.trimmed)) {
          const eBody = slicePythonIndentedBlock(pyLines, nextIdx + 1, cur.indent);
          branches.push({
            label: 'False / else',
            stmts: parsePythonStmts(eBody.bodyLines),
            startLine: nextLine.lineNum,
            endLine: eBody.bodyLines.at(-1)?.lineNum ?? nextLine.lineNum,
          });
          nextIdx = eBody.nextIdx;
          break;
        } else {
          break;
        }
      }

      stmts.push({
        kind: 'if',
        text: `if ${cond}`,
        startLine: cur.lineNum,
        endLine: branches.at(-1)?.endLine ?? cur.lineNum,
        branches,
      });
      i = nextIdx;
      continue;
    }

    if (/^(?:async\s+)?for\b/.test(text) || /^while\b/.test(text)) {
      const { header, endIdx } = collectPythonHeader(pyLines, i);
      const loopBody = slicePythonIndentedBlock(pyLines, endIdx + 1, cur.indent);
      stmts.push({
        kind: 'loop',
        text: header.replace(/:$/, ''),
        startLine: cur.lineNum,
        endLine: loopBody.bodyLines.at(-1)?.lineNum ?? pyLines[endIdx].lineNum,
        body: parsePythonStmts(loopBody.bodyLines),
      });
      i = loopBody.nextIdx;
      continue;
    }

    if (/^try\s*:/.test(text)) {
      const tryBody = slicePythonIndentedBlock(pyLines, i + 1, cur.indent);
      const branches: NonNullable<CStmt['branches']> = [
        {
          label: 'try',
          stmts: parsePythonStmts(tryBody.bodyLines),
          startLine: cur.lineNum,
          endLine: tryBody.bodyLines.at(-1)?.lineNum ?? cur.lineNum,
        },
      ];
      let nextIdx = tryBody.nextIdx;
      while (nextIdx < pyLines.length && pyLines[nextIdx].indent === cur.indent) {
        const nl = pyLines[nextIdx];
        if (/^(?:except\b|else\s*:|finally\s*:)/.test(nl.trimmed)) {
          const hdr = collectPythonHeader(pyLines, nextIdx);
          const b = slicePythonIndentedBlock(pyLines, hdr.endIdx + 1, cur.indent);
          branches.push({
            label: hdr.header.replace(/:$/, ''),
            stmts: parsePythonStmts(b.bodyLines),
            startLine: nl.lineNum,
            endLine: b.bodyLines.at(-1)?.lineNum ?? nl.lineNum,
          });
          nextIdx = b.nextIdx;
        } else {
          break;
        }
      }
      stmts.push({
        kind: 'try',
        text: 'try / except',
        startLine: cur.lineNum,
        endLine: branches.at(-1)?.endLine ?? cur.lineNum,
        branches,
      });
      i = nextIdx;
      continue;
    }

    if (/^match\b/.test(text)) {
      const { header, endIdx } = collectPythonHeader(pyLines, i);
      const matchBody = slicePythonIndentedBlock(pyLines, endIdx + 1, cur.indent);
      const cases: NonNullable<CStmt['branches']> = [];
      let ci = 0;
      while (ci < matchBody.bodyLines.length) {
        const cLine = matchBody.bodyLines[ci];
        if (/^case\b/.test(cLine.trimmed)) {
          const cBody = slicePythonIndentedBlock(matchBody.bodyLines, ci + 1, cLine.indent);
          cases.push({
            label: cLine.trimmed.replace(/:$/, ''),
            stmts: parsePythonStmts(cBody.bodyLines),
            startLine: cLine.lineNum,
            endLine: cBody.bodyLines.at(-1)?.lineNum ?? cLine.lineNum,
          });
          ci = cBody.nextIdx;
        } else {
          ci++;
        }
      }
      stmts.push({
        kind: 'switch',
        text: header.replace(/:$/, ''),
        startLine: cur.lineNum,
        endLine: matchBody.bodyLines.at(-1)?.lineNum ?? pyLines[endIdx].lineNum,
        branches: cases,
      });
      i = matchBody.nextIdx;
      continue;
    }

    if (/^(?:async\s+)?with\b/.test(text)) {
      const { header, endIdx } = collectPythonHeader(pyLines, i);
      const withBody = slicePythonIndentedBlock(pyLines, endIdx + 1, cur.indent);
      stmts.push({
        kind: 'action',
        text: header.replace(/:$/, ''),
        startLine: cur.lineNum,
        endLine: withBody.bodyLines.at(-1)?.lineNum ?? pyLines[endIdx].lineNum,
        body: parsePythonStmts(withBody.bodyLines),
      });
      i = withBody.nextIdx;
      continue;
    }

    if (/^(?:return\b|raise\b|yield\b)/.test(text)) {
      stmts.push({
        kind: 'return',
        text,
        startLine: cur.lineNum,
        endLine: cur.lineNum,
      });
      i++;
      continue;
    }

    if (/^(?:break\b|continue\b)/.test(text)) {
      stmts.push({
        kind: 'jump',
        text,
        startLine: cur.lineNum,
        endLine: cur.lineNum,
      });
      i++;
      continue;
    }

    stmts.push({
      kind: 'action',
      text,
      startLine: cur.lineNum,
      endLine: cur.lineNum,
    });
    i++;
  }

  return stmts;
}

/* ============================================================================
 * AST -> Mermaid Flowchart Emitter (Shared by C/C++ & Python)
 * ========================================================================== */

interface EmitResult {
  entry: string | null;
  exits: Array<{ id: string; label?: string }>;
}

function emitStmtList(builder: MermaidFlowBuilder, stmts: CStmt[], endNodeId: string): EmitResult {
  let entry: string | null = null;
  let openExits: Array<{ id: string; label?: string }> = [];

  const connectFromPrev = (targetId: string) => {
    if (!entry) entry = targetId;
    for (const ex of openExits) {
      builder.addEdge(ex.id, targetId, ex.label);
    }
    openExits = [];
  };

  let idx = 0;
  while (idx < stmts.length) {
    const stmt = stmts[idx];

    // Group consecutive simple actions (without nested body) so diagram stays crisp
    if (stmt.kind === 'action' && (!stmt.body || stmt.body.length === 0)) {
      const group: CStmt[] = [stmt];
      let j = idx + 1;
      while (
        j < stmts.length &&
        stmts[j].kind === 'action' &&
        (stmts[j].body?.length ?? 0) === 0
      ) {
        group.push(stmts[j]);
        j++;
      }
      const firstText = group[0].text;
      const label =
        group.length === 1 ? firstText : `${firstText} (+${group.length - 1} steps)`;
      const nodeId = builder.addNode(
        label,
        group[0].startLine,
        group[group.length - 1].endLine,
        'action',
      );
      connectFromPrev(nodeId);
      openExits = [{ id: nodeId }];
      idx = j;
      continue;
    }

    if (stmt.kind === 'action' && stmt.body && stmt.body.length > 0) {
      const hdrId = builder.addNode(stmt.text, stmt.startLine, stmt.startLine, 'action');
      connectFromPrev(hdrId);
      const inner = emitStmtList(builder, stmt.body, endNodeId);
      if (inner.entry) {
        builder.addEdge(hdrId, inner.entry);
        openExits = inner.exits;
      } else {
        openExits = [{ id: hdrId }];
      }
      idx++;
      continue;
    }

    if (stmt.kind === 'return') {
      const retId = builder.addNode(stmt.text, stmt.startLine, stmt.endLine, 'return');
      connectFromPrev(retId);
      builder.addEdge(retId, endNodeId);
      openExits = [];
      idx++;
      continue;
    }

    if (stmt.kind === 'jump') {
      const jmpId = builder.addNode(stmt.text, stmt.startLine, stmt.endLine, 'action');
      connectFromPrev(jmpId);
      openExits = [{ id: jmpId }];
      idx++;
      continue;
    }

    if (stmt.kind === 'if' && stmt.branches) {
      const condId = builder.addNode(stmt.text, stmt.startLine, stmt.startLine, 'branch');
      connectFromPrev(condId);

      const mergedExits: Array<{ id: string; label?: string }> = [];
      let hasExplicitElse = false;

      for (const br of stmt.branches) {
        if (br.label.startsWith('False')) hasExplicitElse = true;
        const sub = emitStmtList(builder, br.stmts, endNodeId);
        if (sub.entry) {
          builder.addEdge(condId, sub.entry, br.label);
          mergedExits.push(...sub.exits);
        } else {
          mergedExits.push({ id: condId, label: br.label });
        }
      }

      if (!hasExplicitElse) {
        mergedExits.push({ id: condId, label: 'False' });
      }

      openExits = mergedExits;
      idx++;
      continue;
    }

    if (stmt.kind === 'loop') {
      const loopId = builder.addNode(stmt.text, stmt.startLine, stmt.startLine, 'loop');
      connectFromPrev(loopId);

      const sub = emitStmtList(builder, stmt.body ?? [], endNodeId);
      if (sub.entry) {
        builder.addEdge(loopId, sub.entry, 'Loop');
        for (const ex of sub.exits) {
          builder.addEdge(ex.id, loopId, ex.label ?? 'Next');
        }
      }

      openExits = [{ id: loopId, label: 'Done' }];
      idx++;
      continue;
    }

    if ((stmt.kind === 'switch' || stmt.kind === 'try') && stmt.branches) {
      const kind: CfgNodeKind = stmt.kind === 'switch' ? 'switch' : 'try';
      const rootId = builder.addNode(stmt.text, stmt.startLine, stmt.startLine, kind);
      connectFromPrev(rootId);

      const mergedExits: Array<{ id: string; label?: string }> = [];
      for (const br of stmt.branches) {
        const sub = emitStmtList(builder, br.stmts, endNodeId);
        if (sub.entry) {
          builder.addEdge(rootId, sub.entry, br.label);
          mergedExits.push(...sub.exits);
        } else {
          mergedExits.push({ id: rootId, label: br.label });
        }
      }

      if (mergedExits.length === 0) {
        mergedExits.push({ id: rootId });
      }

      openExits = mergedExits;
      idx++;
      continue;
    }

    idx++;
  }

  return { entry, exits: openExits };
}

function buildFunctionFlow(
  id: string,
  name: string,
  signature: string,
  startLine: number,
  endLine: number,
  stmts: CStmt[],
): FunctionCfg {
  const builder = new MermaidFlowBuilder();
  const startId = builder.addNode(`Start: ${name}()`, startLine, startLine, 'start');
  const endId = builder.addNode(`End: ${name}()`, endLine, endLine, 'end');

  const res = emitStmtList(builder, stmts, endId);
  if (res.entry) {
    builder.addEdge(startId, res.entry);
    for (const ex of res.exits) {
      builder.addEdge(ex.id, endId, ex.label);
    }
  } else {
    builder.addEdge(startId, endId);
  }

  return {
    id,
    name,
    signature,
    startLine,
    endLine,
    mermaidCode: builder.toMermaid(),
    nodes: builder.nodes,
  };
}

function buildFileOverview(functions: FunctionCfg[], rawContent: string): FunctionCfg | null {
  if (functions.length === 0) return null;
  const builder = new MermaidFlowBuilder();
  const fnNodeIds = new Map<string, string>();
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n');

  for (const fn of functions) {
    const id = builder.addNode(`${fn.name}()`, fn.startLine, fn.endLine, 'function');
    fnNodeIds.set(fn.name, id);
  }

  // Detect intra-file calls between functions
  let anyCallEdge = false;
  for (const fn of functions) {
    const bodyText = lines.slice(fn.startLine, fn.endLine).join('\n');
    const callerId = fnNodeIds.get(fn.name)!;
    for (const target of functions) {
      if (target.name === fn.name) continue;
      const bareTarget = target.name.split(/[.:]/).pop() ?? target.name;
      const callRe = new RegExp(`\\b${bareTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`);
      if (callRe.test(bodyText)) {
        builder.addEdge(callerId, fnNodeIds.get(target.name)!, 'calls');
        anyCallEdge = true;
      }
    }
  }

  // If no calls found, link sequentially for a clean top-down reading map
  if (!anyCallEdge && functions.length > 1) {
    for (let i = 0; i < functions.length - 1; i++) {
      builder.addEdge(fnNodeIds.get(functions[i].name)!, fnNodeIds.get(functions[i + 1].name)!);
    }
  }

  return {
    id: '__overview__',
    name: 'File Overview (All Functions)',
    signature: `${functions.length} functions`,
    startLine: functions[0].startLine,
    endLine: functions[functions.length - 1].endLine,
    mermaidCode: builder.toMermaid(),
    nodes: builder.nodes,
  };
}

export function extractFileControlFlow(relPath: string, content: string): FileCfgResult {
  const language = detectCfgLanguage(relPath);
  if (language === 'other') {
    return { language, supported: false, functions: [], overview: null };
  }

  const normalized = content.replace(/\r\n/g, '\n');

  if (language === 'python') {
    const pyLines = stripPythonCommentsAndDocstrings(normalized);
    const functions: FunctionCfg[] = [];
    const classStack: Array<{ name: string; indent: number }> = [];

    for (let i = 0; i < pyLines.length; i++) {
      const line = pyLines[i];
      while (classStack.length > 0 && line.indent <= classStack[classStack.length - 1].indent) {
        classStack.pop();
      }

      const clsMatch = line.trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (clsMatch) {
        classStack.push({ name: clsMatch[1], indent: line.indent });
        continue;
      }

      const defMatch = line.trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (defMatch) {
        const hdr = collectPythonHeader(pyLines, i);
        const bodySlice = slicePythonIndentedBlock(pyLines, hdr.endIdx + 1, line.indent);
        const prefix = classStack.length > 0 ? `${classStack[classStack.length - 1].name}.` : '';
        const fullName = `${prefix}${defMatch[1]}`;
        const startLine = line.lineNum;
        const endLine = bodySlice.bodyLines.at(-1)?.lineNum ?? pyLines[hdr.endIdx].lineNum;
        const stmts = parsePythonStmts(bodySlice.bodyLines);

        functions.push(
          buildFunctionFlow(
            `fn-${functions.length + 1}-${fullName}`,
            fullName,
            hdr.header.replace(/:$/, ''),
            startLine,
            endLine,
            stmts,
          ),
        );
      }
    }

    // Also handle top-level Python script without functions
    if (functions.length === 0 && pyLines.length > 0) {
      const stmts = parsePythonStmts(pyLines);
      if (stmts.length > 0) {
        functions.push(
          buildFunctionFlow(
            'fn-module',
            '<module>',
            'Top-level script',
            pyLines[0].lineNum,
            pyLines[pyLines.length - 1].lineNum,
            stmts,
          ),
        );
      }
    }

    return {
      language,
      supported: true,
      functions,
      overview: functions.length > 1 ? buildFileOverview(functions, normalized) : null,
    };
  }

  // C / C++ / JS
  const masked = maskCLikeSource(normalized);
  const lineStarts = buildLineStarts(normalized);
  const spans = extractCLikeFunctions(normalized, masked, lineStarts);

  const functions: FunctionCfg[] = spans.map((span, idx) => {
    const stmts = parseCBlock(normalized, masked, lineStarts, span.bodyStart, span.bodyEnd);
    return buildFunctionFlow(
      `fn-${idx + 1}-${span.name}`,
      span.name,
      span.signature,
      span.startLine,
      span.endLine,
      stmts,
    );
  });

  return {
    language,
    supported: true,
    functions,
    overview: functions.length > 1 ? buildFileOverview(functions, normalized) : null,
  };
}

/**
 * Given a 1-based cursor line in the editor, find the most specific CFG node
 * containing that line (preferring the narrowest line span).
 */
export function findBestCfgNodeForLine(nodes: CfgNodeMeta[], lineNumber: number): CfgNodeMeta | null {
  let best: CfgNodeMeta | null = null;
  let bestSpan = Infinity;

  for (const node of nodes) {
    if (lineNumber >= node.startLine && lineNumber <= node.endLine) {
      const span = node.endLine - node.startLine;
      // Prefer non-start/end nodes on tie
      const penalty = node.kind === 'start' || node.kind === 'end' ? 0.5 : 0;
      if (span + penalty < bestSpan) {
        best = node;
        bestSpan = span + penalty;
      }
    }
  }

  if (best) return best;

  // Fallback: nearest preceding node
  let nearest: CfgNodeMeta | null = null;
  let minDist = Infinity;
  for (const node of nodes) {
    const dist = Math.abs(lineNumber - node.startLine);
    if (dist < minDist) {
      minDist = dist;
      nearest = node;
    }
  }
  return nearest;
}

/**
 * Finds the enclosing function name for a 1-based line number (great for Review Notes!).
 */
export function findEnclosingFunctionName(cfg: FileCfgResult | null, lineNumber: number): string | undefined {
  if (!cfg) return undefined;
  for (const fn of cfg.functions) {
    if (lineNumber >= fn.startLine && lineNumber <= fn.endLine) {
      return fn.name;
    }
  }
  return undefined;
}
