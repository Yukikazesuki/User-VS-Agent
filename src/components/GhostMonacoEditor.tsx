import React, { useEffect, useMemo, useRef } from 'react';
import * as monaco from 'monaco-editor';
import type { ReviewNote } from '../../shared/types';
import type { ParsedUnifiedDiff } from '../engine/diffParser';
import {
  projectGhostDocument,
  type GhostProjection,
  type GhostTypingState,
} from '../engine/ghostEngine';
import { ensureMonacoSetup, VSCODE_DARK_PLUS_THEME } from '../utils/monacoSetup';

export type EditorInteractionMode = 'ghost' | 'diff-ghost' | 'browse';

export interface JumpRequest {
  lineNumber: number;
  nonce: number;
}

export interface RealLineRange {
  startLine: number;
  endLine: number;
}

interface GhostMonacoEditorProps {
  tabId: string;
  content: string;
  language: string;
  mode: EditorInteractionMode;
  ghostState: GhostTypingState;
  parsedDiff: ParsedUnifiedDiff | null;
  showDeletedLines: boolean;
  notes: ReviewNote[];
  jumpRequest: JumpRequest | null;
  onGhostChar: () => void;
  onGhostEnter: () => void;
  onGhostTab: () => void;
  onGhostTabLine: () => void;
  onGhostBackspace: () => void;
  onToggleBrowse: () => void;
  onFakeSave: () => void;
  onOpenNoteComposer: (lineNumber: number) => void;
  onCursorLineChange: (lineNumber: number, column: number) => void;
  onSelectionChange: (range: RealLineRange | null) => void;
  onGhostCustomRange: (startLine: number, endLine?: number) => void;
  onGhostCurrentFunction: (lineNumber: number) => void;
}

function mapRealToNearestDisplay(
  realLine: number,
  projection: GhostProjection | null,
  maxDisplayLine: number,
): number {
  if (!projection) {
    return Math.max(0, Math.min(maxDisplayLine, realLine));
  }
  if (realLine <= 0) return 0;
  const exact = projection.realToDisplay.get(realLine);
  if (exact !== undefined) return exact;

  // Find the closest visible display line whose real line <= realLine
  let fallback = 1;
  for (let i = 0; i < projection.displayToReal.length; i++) {
    if (projection.displayToReal[i] <= realLine) {
      fallback = i + 1;
    } else {
      break;
    }
  }
  return Math.max(1, Math.min(maxDisplayLine, fallback));
}

export const GhostMonacoEditor: React.FC<GhostMonacoEditorProps> = ({
  tabId,
  content,
  language,
  mode,
  ghostState,
  parsedDiff,
  showDeletedLines,
  notes,
  jumpRequest,
  onGhostChar,
  onGhostEnter,
  onGhostTab,
  onGhostTabLine,
  onGhostBackspace,
  onToggleBrowse,
  onFakeSave,
  onOpenNoteComposer,
  onCursorLineChange,
  onSelectionChange,
  onGhostCustomRange,
  onGhostCurrentFunction,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const ghostDecosRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const diffDecosRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const noteDecosRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const flashDecosRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const viewZoneIdsRef = useRef<string[]>([]);
  const suppressCursorEventRef = useRef(false);
  const lastTabIdRef = useRef<string>(tabId);

  const projection = useMemo(
    () => (mode === 'browse' ? null : projectGhostDocument(ghostState)),
    [mode, ghostState],
  );

  const projectionRef = useRef<GhostProjection | null>(projection);
  projectionRef.current = projection;

  const toRealLine = (displayLine: number): number => {
    const proj = projectionRef.current;
    if (!proj) return displayLine;
    return proj.displayToReal[displayLine - 1] ?? displayLine;
  };

  // Keep latest callbacks in refs so Monaco listeners never capture stale closures
  const handlersRef = useRef({
    mode,
    onGhostChar,
    onGhostEnter,
    onGhostTab,
    onGhostTabLine,
    onGhostBackspace,
    onToggleBrowse,
    onFakeSave,
    onOpenNoteComposer,
    onCursorLineChange,
    onSelectionChange,
    onGhostCustomRange,
    onGhostCurrentFunction,
  });
  handlersRef.current = {
    mode,
    onGhostChar,
    onGhostEnter,
    onGhostTab,
    onGhostTabLine,
    onGhostBackspace,
    onToggleBrowse,
    onFakeSave,
    onOpenNoteComposer,
    onCursorLineChange,
    onSelectionChange,
    onGhostCustomRange,
    onGhostCurrentFunction,
  };

  // 1. Mount Monaco once
  useEffect(() => {
    ensureMonacoSetup();
    const container = containerRef.current;
    if (!container) return;

    const initialValue = projectionRef.current ? projectionRef.current.displayText : content;
    const editor = monaco.editor.create(container, {
      value: initialValue,
      language,
      theme: VSCODE_DARK_PLUS_THEME,
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      fontFamily: "'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace",
      fontSize: 14,
      lineHeight: 22,
      fontLigatures: true,
      minimap: { enabled: true, scale: 1, renderCharacters: false },
      glyphMargin: true,
      folding: true,
      lineNumbers: 'on',
      renderLineHighlight: 'all',
      scrollBeyondLastLine: true,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorStyle: 'line',
      cursorWidth: 2,
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: true },
      padding: { top: 8, bottom: 24 },
      scrollbar: {
        verticalScrollbarSize: 10,
        horizontalScrollbarSize: 10,
      },
      contextmenu: true,
    });

    editorRef.current = editor;
    ghostDecosRef.current = editor.createDecorationsCollection();
    diffDecosRef.current = editor.createDecorationsCollection();
    noteDecosRef.current = editor.createDecorationsCollection();
    flashDecosRef.current = editor.createDecorationsCollection();

    const keyDisposable = editor.onKeyDown((e) => {
      const h = handlersRef.current;
      const evt = e.browserEvent;
      const ctrlOrMeta = evt.ctrlKey || evt.metaKey;

      // Fake Save: Ctrl+S (NEVER writes to disk)
      if (ctrlOrMeta && !evt.altKey && evt.key.toLowerCase() === 's') {
        e.preventDefault();
        e.stopPropagation();
        evt.stopPropagation();
        h.onFakeSave();
        return;
      }

      // Add Review Note: Ctrl+M (maps display line -> real line!)
      if (ctrlOrMeta && !evt.altKey && evt.key.toLowerCase() === 'm') {
        e.preventDefault();
        e.stopPropagation();
        const pos = editor.getPosition();
        h.onOpenNoteComposer(toRealLine(pos?.lineNumber ?? 1));
        return;
      }

      // Ghost-Type Selected Lines or Start From Cursor Line: Alt+G
      if (evt.altKey && !ctrlOrMeta && evt.key.toLowerCase() === 'g') {
        e.preventDefault();
        e.stopPropagation();
        const sel = editor.getSelection();
        if (sel && !sel.isEmpty()) {
          const rStart = toRealLine(sel.startLineNumber);
          const rEnd = toRealLine(sel.endLineNumber);
          h.onGhostCustomRange(rStart, rEnd);
        } else {
          const pos = editor.getPosition();
          h.onGhostCustomRange(toRealLine(pos?.lineNumber ?? 1));
        }
        return;
      }

      // Escape: Toggle Ghost Typing <-> Normal Read-Only Browse
      if (evt.key === 'Escape' && !ctrlOrMeta && !evt.altKey) {
        e.preventDefault();
        e.stopPropagation();
        h.onToggleBrowse();
        return;
      }

      if (h.mode === 'browse') {
        return;
      }

      if (ctrlOrMeta || evt.altKey) {
        return;
      }

      const navKeys = new Set([
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Home',
        'End',
        'PageUp',
        'PageDown',
        'Shift',
        'Control',
        'Alt',
        'Meta',
        'CapsLock',
        'Insert',
        'Delete',
        'F1',
        'F2',
        'F3',
        'F4',
        'F5',
        'F6',
        'F7',
        'F8',
        'F9',
        'F10',
        'F11',
        'F12',
      ]);
      if (navKeys.has(evt.key)) {
        return;
      }

      if (evt.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        if (evt.shiftKey) {
          h.onGhostTabLine();
        } else {
          h.onGhostTab();
        }
        return;
      }

      if (evt.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        h.onGhostBackspace();
        return;
      }

      if (evt.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        h.onGhostEnter();
        return;
      }

      if (evt.key.length === 1 || evt.key === 'Process') {
        e.preventDefault();
        e.stopPropagation();
        h.onGhostChar();
      }
    });

    const mouseDisposable = editor.onMouseDown((e) => {
      const targetType = e.target.type;
      const dispLine = e.target.position?.lineNumber;
      if (!dispLine) return;

      if (
        targetType === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        targetType === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
      ) {
        handlersRef.current.onOpenNoteComposer(toRealLine(dispLine));
      }
    });

    const cursorDisposable = editor.onDidChangeCursorPosition((e) => {
      if (suppressCursorEventRef.current) return;
      handlersRef.current.onCursorLineChange(toRealLine(e.position.lineNumber), e.position.column);
    });

    const selectionDisposable = editor.onDidChangeCursorSelection((e) => {
      if (suppressCursorEventRef.current) return;
      const sel = e.selection;
      if (sel.isEmpty()) {
        handlersRef.current.onSelectionChange(null);
      } else {
        const startReal = toRealLine(sel.startLineNumber);
        const endReal = toRealLine(sel.endLineNumber);
        handlersRef.current.onSelectionChange({
          startLine: Math.min(startReal, endReal),
          endLine: Math.max(startReal, endReal),
        });
      }
    });

    // Native VS Code-style Right-Click Context Menu Actions
    const actGhostSelection = editor.addAction({
      id: 'uva.ghostSelection',
      label: 'User VS Agent: Ghost-Type Selection / From Here (Alt+G)',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1,
      run(ed) {
        const sel = ed.getSelection();
        if (sel && !sel.isEmpty()) {
          handlersRef.current.onGhostCustomRange(
            toRealLine(sel.startLineNumber),
            toRealLine(sel.endLineNumber),
          );
        } else {
          const pos = ed.getPosition();
          handlersRef.current.onGhostCustomRange(toRealLine(pos?.lineNumber ?? 1));
        }
      },
    });

    const actGhostFunction = editor.addAction({
      id: 'uva.ghostFunction',
      label: 'User VS Agent: Ghost-Type Current Function',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 2,
      run(ed) {
        const pos = ed.getPosition();
        handlersRef.current.onGhostCurrentFunction(toRealLine(pos?.lineNumber ?? 1));
      },
    });

    const actAddNote = editor.addAction({
      id: 'uva.addReviewNote',
      label: 'User VS Agent: Add Review Note Here (Ctrl+M)',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 3,
      run(ed) {
        const pos = ed.getPosition();
        handlersRef.current.onOpenNoteComposer(toRealLine(pos?.lineNumber ?? 1));
      },
    });

    return () => {
      keyDisposable.dispose();
      mouseDisposable.dispose();
      cursorDisposable.dispose();
      selectionDisposable.dispose();
      actGhostSelection.dispose();
      actGhostFunction.dispose();
      actAddNote.dispose();
      editor.dispose();
      editorRef.current = null;
    };
  }, []);

  // 2. Sync model text, language, Copilot 1-2 line ghost decorations, and cursor smoothly
  useEffect(() => {
    const editor = editorRef.current;
    const decos = ghostDecosRef.current;
    if (!editor || !decos) return;
    const model = editor.getModel();
    if (!model) return;

    const targetText = projection ? projection.displayText : content;
    const tabChanged = lastTabIdRef.current !== tabId;
    lastTabIdRef.current = tabId;

    if (model.getValue() !== targetText) {
      const prevScrollTop = editor.getScrollTop();
      suppressCursorEventRef.current = true;
      model.setValue(targetText);
      if (!tabChanged) {
        editor.setScrollTop(prevScrollTop);
      }
      suppressCursorEventRef.current = false;
    }

    monaco.editor.setModelLanguage(model, language);

    if (tabChanged) {
      editor.focus();
    }

    if (!projection) {
      decos.clear();
      return;
    }

    const monacoDecos: monaco.editor.IModelDeltaDecoration[] = projection.ghostDecorations.map(
      (r) => ({
        range: new monaco.Range(r.startLine, r.startCol, r.endLine, r.endCol),
        options: {
          inlineClassName: r.isNextChunk ? 'ghost-untyped ghost-next-chunk' : 'ghost-untyped',
        },
      }),
    );

    monacoDecos.push({
      range: new monaco.Range(
        projection.cursorDisplayLine,
        1,
        projection.cursorDisplayLine,
        1,
      ),
      options: {
        isWholeLine: true,
        className: 'ghost-active-line',
      },
    });

    decos.set(monacoDecos);

    const currentPos = editor.getPosition();
    if (
      !currentPos ||
      currentPos.lineNumber !== projection.cursorDisplayLine ||
      currentPos.column !== projection.cursorDisplayCol
    ) {
      suppressCursorEventRef.current = true;
      editor.setPosition({
        lineNumber: projection.cursorDisplayLine,
        column: projection.cursorDisplayCol,
      });
      if (tabChanged) {
        editor.revealLineInCenter(projection.cursorDisplayLine, monaco.editor.ScrollType.Immediate);
      } else {
        editor.revealPositionInCenterIfOutsideViewport(
          {
            lineNumber: projection.cursorDisplayLine,
            column: projection.cursorDisplayCol,
          },
          monaco.editor.ScrollType.Smooth,
        );
      }
      suppressCursorEventRef.current = false;
    }
  }, [tabId, content, language, projection]);

  // 3. Sync Git Diff decorations & deleted line ViewZones (mapped real -> display line!)
  useEffect(() => {
    const editor = editorRef.current;
    const diffDecos = diffDecosRef.current;
    if (!editor || !diffDecos) return;
    const model = editor.getModel();
    const maxDisp = model ? model.getLineCount() : 1;

    if (!parsedDiff || (parsedDiff.addedLines.size === 0 && parsedDiff.deletedBlocks.length === 0)) {
      diffDecos.clear();
    } else {
      const decos: monaco.editor.IModelDeltaDecoration[] = [];
      for (const realLn of parsedDiff.addedLines) {
        const dispLn = projection ? projection.realToDisplay.get(realLn) : realLn;
        if (!dispLn || dispLn < 1 || dispLn > maxDisp) continue;
        decos.push({
          range: new monaco.Range(dispLn, 1, dispLn, 1),
          options: {
            isWholeLine: true,
            className: 'diff-added-line',
            linesDecorationsClassName: 'diff-added-gutter',
          },
        });
      }
      diffDecos.set(decos);
    }

    editor.changeViewZones((accessor) => {
      for (const id of viewZoneIdsRef.current) {
        accessor.removeZone(id);
      }
      viewZoneIdsRef.current = [];

      if (!parsedDiff || !showDeletedLines || parsedDiff.deletedBlocks.length === 0) {
        return;
      }

      for (const block of parsedDiff.deletedBlocks) {
        const afterDisp = mapRealToNearestDisplay(block.afterLine, projection, maxDisp);
        const domNode = document.createElement('div');
        domNode.className = 'diff-deleted-zone';
        for (const delLine of block.lines) {
          const row = document.createElement('div');
          row.className = 'diff-deleted-zone-row';
          const prefix = document.createElement('span');
          prefix.className = 'diff-deleted-minus';
          prefix.textContent = '-';
          const text = document.createElement('span');
          text.textContent = delLine;
          row.appendChild(prefix);
          row.appendChild(text);
          domNode.appendChild(row);
        }

        const zoneId = accessor.addZone({
          afterLineNumber: afterDisp,
          heightInLines: block.lines.length,
          domNode,
          suppressMouseDown: true,
        });
        viewZoneIdsRef.current.push(zoneId);
      }
    });
  }, [parsedDiff, showDeletedLines, tabId, projection]);

  // 4. Sync Review Notes gutter decorations (mapped real -> display line!)
  useEffect(() => {
    const noteDecos = noteDecosRef.current;
    if (!noteDecos) return;

    const decos: monaco.editor.IModelDeltaDecoration[] = [];
    for (const note of notes) {
      const dispLn = projection ? projection.realToDisplay.get(note.lineNumber) : note.lineNumber;
      if (!dispLn) continue;
      decos.push({
        range: new monaco.Range(dispLn, 1, dispLn, 1),
        options: {
          isWholeLine: true,
          className: 'review-note-line',
          glyphMarginClassName: 'review-note-glyph',
          glyphMarginHoverMessage: {
            value: `**[${note.tag}] Review Note (L${note.lineNumber})**\n\n${note.comment}`,
          },
        },
      });
    }
    noteDecos.set(decos);
  }, [notes, projection]);

  // 5. Handle jump-to-line requests (from Flowchart clicks or Review Notes — real line -> display line!)
  useEffect(() => {
    if (!jumpRequest) return;
    const editor = editorRef.current;
    const flashDecos = flashDecosRef.current;
    if (!editor) return;

    const model = editor.getModel();
    const maxLine = model ? model.getLineCount() : 1;
    const targetDispLine = mapRealToNearestDisplay(jumpRequest.lineNumber, projectionRef.current, maxLine);

    editor.revealLineInCenter(targetDispLine, monaco.editor.ScrollType.Smooth);
    editor.focus();

    if (flashDecos) {
      flashDecos.set([
        {
          range: new monaco.Range(targetDispLine, 1, targetDispLine, 1),
          options: {
            isWholeLine: true,
            className: 'jump-flash-line',
          },
        },
      ]);
      const timer = window.setTimeout(() => {
        flashDecos.clear();
      }, 950);
      return () => window.clearTimeout(timer);
    }
  }, [jumpRequest]);

  return (
    <div
      className={`monaco-host ${mode === 'browse' ? 'mode-browse' : 'mode-ghost'}`}
      ref={containerRef}
    />
  );
};
