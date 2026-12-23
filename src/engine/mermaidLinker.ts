export interface ExtractedMermaidNode {
  id: string;
  label: string;
}

export interface LinkedMermaidNode {
  nodeId: string;
  label: string;
  lineNumber: number;
  endLineNumber: number;
  matchedSymbol: string;
  score: number;
}

interface CodeSymbolEntry {
  symbol: string;
  lower: string;
  lineNumber: number;
  endLineNumber: number;
  priority: number; // higher = stronger definition (function/state/case > mention)
}

const STOP_WORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'return',
  'true',
  'false',
  'null',
  'none',
  'void',
  'int',
  'float',
  'double',
  'char',
  'bool',
  'const',
  'static',
  'struct',
  'class',
  'def',
  'self',
  'start',
  'end',
  'done',
  'next',
  'error',
  'check',
  'data',
  'value',
  'result',
  'state',
  'step',
  'init',
]);

/**
 * Extracts node IDs and labels from arbitrary Mermaid flowchart / stateDiagram / sequenceDiagram code.
 */
export function parseMermaidNodes(mermaidCode: string): ExtractedMermaidNode[] {
  const nodes = new Map<string, string>();
  const lines = mermaidCode.replace(/\r\n/g, '\n').split('\n');

  const upsert = (id: string, label: string) => {
    const cleanId = id.trim();
    if (!cleanId || /^(subgraph|end|classDef|class|style|linkStyle|click|flowchart|graph|stateDiagram|sequenceDiagram|direction)$/i.test(cleanId)) {
      return;
    }
    const cleanLabel = label.replace(/^["']|["']$/g, '').trim() || cleanId;
    const prev = nodes.get(cleanId);
    if (!prev || cleanLabel.length > prev.length) {
      nodes.set(cleanId, cleanLabel);
    }
  };

  // Match shapes: A["label"], A[label], A("label"), A(["label"]), A{"label"}, A(("label")), A[/"label"/]
  const shapeRe =
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*(?:\(\["([^"]+)"\]\)|\(\[([^\]]+)\]\)|\[\["([^"]+)"\]\]|\[\[([^\]]+)\]\]|\(\("([^"]+)"\)\)|\(\(([^)]+)\)\)|\[\/"([^"]+)"\/\]|\[\/([^/]+)\/\]|\["([^"]+)"\]|\[([^\]]+)\]|\{"([^"]+)"\}|\{([^}]+)\}|\("([^"]+)"\)|\(([^)]+)\))/g;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    if (/^(classDef|class|style|linkStyle|click|direction)\b/i.test(trimmed)) continue;

    // stateDiagram: state "Label" as ID
    const stateAs = trimmed.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_-]*)/i);
    if (stateAs) {
      upsert(stateAs[2], stateAs[1]);
      continue;
    }

    // stateDiagram: STATE_NAME : Description
    const stateColon = trimmed.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/);
    if (stateColon && !trimmed.includes('-->')) {
      upsert(stateColon[1], `${stateColon[1]} ${stateColon[2]}`);
      continue;
    }

    // sequenceDiagram: participant A as Label
    const participant = trimmed.match(/^(?:participant|actor)\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s+as\s+(.+))?$/i);
    if (participant) {
      upsert(participant[1], participant[2] ?? participant[1]);
      continue;
    }

    // Flowchart / graph node shapes
    let m: RegExpExecArray | null;
    shapeRe.lastIndex = 0;
    while ((m = shapeRe.exec(trimmed)) !== null) {
      const id = m[1];
      const label = m.slice(2).find((g) => g !== undefined) ?? id;
      upsert(id, label);
    }

    // Also bare state/flow IDs connected by arrows: A --> B
    const arrowMatch = trimmed.match(
      /^([A-Za-z_][A-Za-z0-9_-]*)\s*(?:-->|-.->|==>|->)\s*(?:\|[^|]*\|\s*)?([A-Za-z_][A-Za-z0-9_-]*)/,
    );
    if (arrowMatch) {
      if (!nodes.has(arrowMatch[1])) upsert(arrowMatch[1], arrowMatch[1]);
      if (!nodes.has(arrowMatch[2])) upsert(arrowMatch[2], arrowMatch[2]);
    }
  }

  return Array.from(nodes.entries()).map(([id, label]) => ({ id, label }));
}

/**
 * Indexes function names, classes, states, enum constants, #defines, and case labels in source code.
 */
export function indexCodeSymbols(content: string): CodeSymbolEntry[] {
  const entries: CodeSymbolEntry[] = [];
  const lines = content.replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];

    // Python def / class
    const pyDef = line.match(/^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (pyDef) {
      entries.push({
        symbol: pyDef[1],
        lower: pyDef[1].toLowerCase(),
        lineNumber: lineNum,
        endLineNumber: lineNum,
        priority: 100,
      });
      continue;
    }

    // C/C++ #define MACRO
    const macro = line.match(/^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (macro) {
      entries.push({
        symbol: macro[1],
        lower: macro[1].toLowerCase(),
        lineNumber: lineNum,
        endLineNumber: lineNum,
        priority: 75,
      });
      continue;
    }

    // switch case STATE_XYZ:
    const caseLabel = line.match(/\bcase\s+([A-Za-z_][A-Za-z0-9_:]*)\s*:/);
    if (caseLabel) {
      const sym = caseLabel[1].split('::').pop()!;
      entries.push({
        symbol: sym,
        lower: sym.toLowerCase(),
        lineNumber: lineNum,
        endLineNumber: lineNum,
        priority: 95,
      });
      continue;
    }

    // C/C++/JS function definition heuristic
    const fnDef = line.match(
      /^\s*(?:(?:static|inline|extern|virtual|async|export|public|private|protected)\s+)*[A-Za-z_~][A-Za-z0-9_:*&<>\s]*?\b([A-Za-z_~][A-Za-z0-9_]*)\s*\([^;]*\)\s*(?:const\s*)?(?:\{|$)/,
    );
    if (fnDef && !/^(if|for|while|switch|catch|else)$/.test(fnDef[1])) {
      entries.push({
        symbol: fnDef[1],
        lower: fnDef[1].toLowerCase(),
        lineNumber: lineNum,
        endLineNumber: lineNum,
        priority: 90,
      });
    }

    // UPPER_CASE state / enum constants or assignments (e.g. state = STATE_TRACKING)
    const upperMatches = line.matchAll(/\b([A-Z][A-Z0-9_]{3,})\b/g);
    for (const um of upperMatches) {
      entries.push({
        symbol: um[1],
        lower: um[1].toLowerCase(),
        lineNumber: lineNum,
        endLineNumber: lineNum,
        priority: 65,
      });
    }
  }

  return entries;
}

/**
 * Matches Mermaid diagram nodes against lines in the currently open file.
 * Supports:
 * 1) Explicit line markers inside labels (`L42` or `:42`)
 * 2) Exact function / state / case / enum symbol matches
 * 3) Identifier token matches inside node ID or label
 */
export function linkMermaidToFile(
  mermaidCode: string,
  fileContent: string,
): Record<string, LinkedMermaidNode> {
  const nodes = parseMermaidNodes(mermaidCode);
  const symbols = indexCodeSymbols(fileContent);
  const lines = fileContent.replace(/\r\n/g, '\n').split('\n');
  const map: Record<string, LinkedMermaidNode> = {};

  for (const node of nodes) {
    const combined = `${node.id} ${node.label}`;

    // 1) Explicit line number tag e.g. "(L42)" or ":42"
    const explicitLine = combined.match(/(?:\bL(\d+)\b|:(\d+)\b)/);
    if (explicitLine) {
      const ln = Number(explicitLine[1] ?? explicitLine[2]);
      if (ln >= 1 && ln <= lines.length) {
        map[node.id] = {
          nodeId: node.id,
          label: node.label,
          lineNumber: ln,
          endLineNumber: ln,
          matchedSymbol: `L${ln}`,
          score: 200,
        };
        continue;
      }
    }

    // Extract candidate identifier tokens from node ID & label
    const tokenSet = new Set<string>();
    for (const m of combined.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g)) {
      const tok = m[0];
      if (!STOP_WORDS.has(tok.toLowerCase())) {
        tokenSet.add(tok);
      }
    }

    let best: LinkedMermaidNode | null = null;

    // 2) Match against indexed code symbols (functions, cases, states, classes)
    for (const sym of symbols) {
      for (const tok of tokenSet) {
        const tokLower = tok.toLowerCase();
        let score = 0;
        if (sym.symbol === tok) {
          score = sym.priority + 50;
        } else if (sym.lower === tokLower) {
          score = sym.priority + 35;
        } else if (tok.length >= 5 && (sym.lower.includes(tokLower) || tokLower.includes(sym.lower))) {
          score = sym.priority + 10;
        }
        if (score > 0 && (!best || score > best.score)) {
          best = {
            nodeId: node.id,
            label: node.label,
            lineNumber: sym.lineNumber,
            endLineNumber: sym.endLineNumber,
            matchedSymbol: sym.symbol,
            score,
          };
        }
      }
    }

    // 3) Fallback: direct identifier scan in file lines (e.g. call or variable name)
    if (!best) {
      const sortedTokens = Array.from(tokenSet).sort((a, b) => b.length - a.length);
      for (const tok of sortedTokens) {
        if (tok.length < 4) continue;
        const re = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
        for (let ln = 0; ln < lines.length; ln++) {
          if (re.test(lines[ln])) {
            best = {
              nodeId: node.id,
              label: node.label,
              lineNumber: ln + 1,
              endLineNumber: ln + 1,
              matchedSymbol: tok,
              score: 40,
            };
            break;
          }
        }
        if (best) break;
      }
    }

    if (best) {
      map[node.id] = best;
    }
  }

  // Expand endLineNumber of matched nodes up to the next matched symbol's line for smooth editor->diagram tracking
  const ordered = Object.values(map).sort((a, b) => a.lineNumber - b.lineNumber);
  for (let i = 0; i < ordered.length; i++) {
    const cur = ordered[i];
    const next = ordered[i + 1];
    cur.endLineNumber = next ? Math.max(cur.lineNumber, next.lineNumber - 1) : lines.length;
  }

  return map;
}

export function findActiveLinkedNodeForLine(
  links: Record<string, LinkedMermaidNode>,
  lineNumber: number,
): LinkedMermaidNode | null {
  const entries = Object.values(links);
  if (entries.length === 0) return null;

  let best: LinkedMermaidNode | null = null;
  for (const item of entries) {
    if (lineNumber >= item.lineNumber && lineNumber <= item.endLineNumber) {
      if (!best || item.lineNumber >= best.lineNumber) {
        best = item;
      }
    }
  }
  return best;
}
