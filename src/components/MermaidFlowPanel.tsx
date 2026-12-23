import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  Crosshair,
  GitFork,
  Link2,
  Lock,
  Maximize2,
  Network,
  Unlock,
  ZoomIn,
  ZoomOut,
  Code2,
} from 'lucide-react';
import type { RepoMermaidItem } from '../../shared/types';
import {
  findBestCfgNodeForLine,
  type FileCfgResult,
  type FunctionCfg,
} from '../engine/cfgParser';
import {
  findActiveLinkedNodeForLine,
  linkMermaidToFile,
} from '../engine/mermaidLinker';

let mermaidInitialized = false;
let renderSeq = 0;

function initMermaidOnce(): void {
  if (mermaidInitialized) return;
  mermaidInitialized = true;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme: 'dark',
    fontFamily: "'Segoe UI', 'Cascadia Code', Consolas, sans-serif",
    flowchart: {
      htmlLabels: true,
      curve: 'basis',
      padding: 12,
      nodeSpacing: 36,
      rankSpacing: 44,
    },
    themeVariables: {
      darkMode: true,
      background: '#1e1e1e',
      primaryColor: '#252526',
      primaryTextColor: '#d4d4d4',
      primaryBorderColor: '#4e4e52',
      lineColor: '#6c7684',
      secondaryColor: '#2d2d30',
      tertiaryColor: '#1e1e1e',
      edgeLabelBackground: '#1e1e1e',
      fontSize: '13px',
    },
  });
}

export type FlowSourceMode = 'cfg' | 'repo-mermaid';

interface MermaidFlowPanelProps {
  relPath: string | null;
  fileContent: string;
  cfgResult: FileCfgResult | null;
  repoMermaidItems: RepoMermaidItem[];
  sourceMode: FlowSourceMode;
  selectedRepoMermaidId: string | null;
  activeLine: number;
  onChangeSourceMode: (mode: FlowSourceMode) => void;
  onSelectRepoMermaidId: (id: string) => void;
  onJumpToLine: (lineNumber: number) => void;
  onOpenMermaidSource?: (relPath: string, lineNumber: number) => void;
}

/**
 * Resolves a Mermaid SVG node <g> element back to its original diagram node ID.
 * Handles Mermaid v11 ID patterns like "flowchart-N3-14", "state-S1-9", or data-id="N3".
 */
function resolveSvgNodeId(el: Element, knownIds: Set<string>): string | null {
  const dataId = el.getAttribute('data-id');
  if (dataId && knownIds.has(dataId)) return dataId;

  const rawId = el.getAttribute('id') ?? '';
  if (knownIds.has(rawId)) return rawId;

  // Strip prefix like "flowchart-" / "state-" and trailing "-<digits>"
  const stripped = rawId
    .replace(/^(?:flowchart|state|classId)-/, '')
    .replace(/-\d+$/, '');
  if (knownIds.has(stripped)) return stripped;

  for (const id of knownIds) {
    if (rawId.includes(`-${id}-`) || rawId.endsWith(`-${id}`)) {
      return id;
    }
  }
  return null;
}

export const MermaidFlowPanel: React.FC<MermaidFlowPanelProps> = ({
  relPath,
  fileContent,
  cfgResult,
  repoMermaidItems,
  sourceMode,
  selectedRepoMermaidId,
  activeLine,
  onChangeSourceMode,
  onSelectRepoMermaidId,
  onJumpToLine,
  onOpenMermaidSource,
}) => {
  const [selectedFnId, setSelectedFnId] = useState<string>('');
  const [autoFollowFn, setAutoFollowFn] = useState(true);
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showRawSource, setShowRawSource] = useState(false);

  // Pan & Zoom state
  const [transform, setTransform] = useState({ x: 24, y: 24, scale: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  // Build available CFG choices (functions + optional file overview)
  const cfgChoices: FunctionCfg[] = useMemo(() => {
    if (!cfgResult || !cfgResult.supported) return [];
    const list: FunctionCfg[] = [];
    if (cfgResult.overview) list.push(cfgResult.overview);
    list.push(...cfgResult.functions);
    return list;
  }, [cfgResult]);

  // Auto-select enclosing function as user types/moves cursor across a file
  useEffect(() => {
    if (sourceMode !== 'cfg' || !cfgResult || cfgResult.functions.length === 0) return;
    if (!autoFollowFn && selectedFnId && cfgChoices.some((c) => c.id === selectedFnId)) {
      return;
    }
    const enclosing = cfgResult.functions.find(
      (fn) => activeLine >= fn.startLine && activeLine <= fn.endLine,
    );
    if (enclosing) {
      setSelectedFnId(enclosing.id);
    } else if (!selectedFnId || !cfgChoices.some((c) => c.id === selectedFnId)) {
      setSelectedFnId(cfgResult.functions[0].id);
    }
  }, [activeLine, autoFollowFn, cfgChoices, cfgResult, selectedFnId, sourceMode]);

  const activeCfg: FunctionCfg | null = useMemo(() => {
    if (sourceMode !== 'cfg' || cfgChoices.length === 0) return null;
    return cfgChoices.find((c) => c.id === selectedFnId) ?? cfgResult?.functions[0] ?? cfgChoices[0];
  }, [sourceMode, cfgChoices, selectedFnId, cfgResult]);

  const activeRepoMermaid: RepoMermaidItem | null = useMemo(() => {
    if (sourceMode !== 'repo-mermaid' || repoMermaidItems.length === 0) return null;
    return (
      repoMermaidItems.find((item) => item.id === selectedRepoMermaidId) ?? repoMermaidItems[0]
    );
  }, [sourceMode, repoMermaidItems, selectedRepoMermaidId]);

  const repoLinks = useMemo(() => {
    if (sourceMode !== 'repo-mermaid' || !activeRepoMermaid || !fileContent) {
      return {};
    }
    return linkMermaidToFile(activeRepoMermaid.code, fileContent);
  }, [sourceMode, activeRepoMermaid, fileContent]);

  const activeMermaidCode = useMemo(() => {
    if (sourceMode === 'cfg') return activeCfg?.mermaidCode ?? '';
    return activeRepoMermaid?.code ?? '';
  }, [sourceMode, activeCfg, activeRepoMermaid]);

  // Map nodeId -> target line number & tooltip
  const nodeLineMap = useMemo(() => {
    const map = new Map<string, { lineNumber: number; label: string }>();
    if (sourceMode === 'cfg' && activeCfg) {
      for (const n of activeCfg.nodes) {
        map.set(n.id, {
          lineNumber: n.startLine,
          label: `L${n.startLine}${n.endLine !== n.startLine ? `-L${n.endLine}` : ''}`,
        });
      }
    } else if (sourceMode === 'repo-mermaid') {
      for (const link of Object.values(repoLinks)) {
        map.set(link.nodeId, {
          lineNumber: link.lineNumber,
          label: `${link.matchedSymbol} (L${link.lineNumber})`,
        });
      }
    }
    return map;
  }, [sourceMode, activeCfg, repoLinks]);

  // Determine currently active node ID based on activeLine in Monaco
  const activeNodeId = useMemo(() => {
    if (sourceMode === 'cfg' && activeCfg) {
      return findBestCfgNodeForLine(activeCfg.nodes, activeLine)?.id ?? null;
    }
    if (sourceMode === 'repo-mermaid') {
      return findActiveLinkedNodeForLine(repoLinks, activeLine)?.nodeId ?? null;
    }
    return null;
  }, [sourceMode, activeCfg, repoLinks, activeLine]);

  // Render Mermaid SVG whenever diagram source changes
  useEffect(() => {
    initMermaidOnce();
    let cancelled = false;

    if (!activeMermaidCode.trim()) {
      setSvgMarkup('');
      setRenderError(null);
      return;
    }

    const id = `uva-mmd-${++renderSeq}`;
    mermaid
      .render(id, activeMermaidCode)
      .then(({ svg }) => {
        if (cancelled) return;
        setSvgMarkup(svg);
        setRenderError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSvgMarkup('');
        setRenderError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [activeMermaidCode]);

  // Fit diagram nicely into viewport when a new SVG renders
  const fitToViewport = useCallback(() => {
    const vp = viewportRef.current;
    const host = svgHostRef.current;
    if (!vp || !host) return;
    const svgEl = host.querySelector('svg');
    if (!svgEl) return;

    const vb = svgEl.viewBox?.baseVal;
    const svgW = (vb && vb.width > 0 ? vb.width : svgEl.getBoundingClientRect().width) || 400;
    const svgH = (vb && vb.height > 0 ? vb.height : svgEl.getBoundingClientRect().height) || 400;

    const vpRect = vp.getBoundingClientRect();
    const pad = 28;
    const scaleX = (vpRect.width - pad * 2) / svgW;
    const scaleY = (vpRect.height - pad * 2) / svgH;
    const nextScale = Math.max(0.35, Math.min(1.15, Math.min(scaleX, scaleY)));
    const nextX = Math.max(16, (vpRect.width - svgW * nextScale) / 2);
    const nextY = 20;
    setTransform({ x: nextX, y: nextY, scale: nextScale });
  }, []);

  useEffect(() => {
    if (!svgMarkup) return;
    const timer = window.setTimeout(() => {
      fitToViewport();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [svgMarkup, fitToViewport]);

  // Center the active node smoothly in the viewport
  const centerActiveNode = useCallback(
    (nodeId: string | null) => {
      if (!nodeId) return;
      const vp = viewportRef.current;
      const host = svgHostRef.current;
      if (!vp || !host) return;

      const knownIds = new Set(nodeLineMap.keys());
      const candidates = host.querySelectorAll('g.node, g.statediagram-state');
      let targetEl: Element | null = null;
      candidates.forEach((el) => {
        if (!targetEl && resolveSvgNodeId(el, knownIds) === nodeId) {
          targetEl = el;
        }
      });
      if (!targetEl) return;

      const vpRect = vp.getBoundingClientRect();
      const nodeRect = (targetEl as Element).getBoundingClientRect();
      const nodeCenterX = nodeRect.left + nodeRect.width / 2;
      const nodeCenterY = nodeRect.top + nodeRect.height / 2;
      const vpCenterX = vpRect.left + vpRect.width / 2;
      const vpCenterY = vpRect.top + vpRect.height / 2;

      const dx = vpCenterX - nodeCenterX;
      const dy = vpCenterY - nodeCenterY;

      // Only pan if node is meaningfully away from center (avoid tiny jitter)
      if (Math.hypot(dx, dy) > 18) {
        setTransform((prev) => ({
          ...prev,
          x: prev.x + dx,
          y: prev.y + dy,
        }));
      }
    },
    [nodeLineMap],
  );

  // Wire up SVG node click handlers + active node highlight & auto-centering
  useEffect(() => {
    const host = svgHostRef.current;
    if (!host || !svgMarkup) return;

    const knownIds = new Set(nodeLineMap.keys());
    const nodeElements = host.querySelectorAll('g.node, g.statediagram-state');
    const cleanups: Array<() => void> = [];

    nodeElements.forEach((el) => {
      const resolvedId = resolveSvgNodeId(el, knownIds);
      el.classList.remove('uva-node-active', 'uva-node-clickable');

      if (!resolvedId) return;
      const meta = nodeLineMap.get(resolvedId);
      if (!meta) return;

      el.classList.add('uva-node-clickable');
      el.setAttribute('data-jump-line', String(meta.lineNumber));

      // Tooltip inside SVG
      let titleEl: Element | null = el.querySelector('title');
      if (!titleEl) {
        titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        el.prepend(titleEl);
      }
      titleEl.textContent = `Click to jump to ${meta.label}`;

      if (resolvedId === activeNodeId) {
        el.classList.add('uva-node-active');
      }

      const handleClick = (evt: Event) => {
        evt.stopPropagation();
        onJumpToLine(meta.lineNumber);
      };
      el.addEventListener('click', handleClick);
      cleanups.push(() => el.removeEventListener('click', handleClick));
    });

    if (activeNodeId) {
      const raf = requestAnimationFrame(() => centerActiveNode(activeNodeId));
      cleanups.push(() => cancelAnimationFrame(raf));
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [svgMarkup, nodeLineMap, activeNodeId, onJumpToLine, centerActiveNode]);

  // Mouse Wheel Zoom (centered around pointer)
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setTransform((prev) => {
      const nextScale = Math.max(0.25, Math.min(3.0, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: mouseX - (mouseX - prev.x) * ratio,
        y: mouseY - (mouseY - prev.y) * ratio,
      };
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Allow clicks on nodes without initiating drag
    if ((e.target as Element).closest('.uva-node-clickable')) return;
    dragStateRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: transformRef.current.x,
      origY: transformRef.current.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.dragging) return;
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    setTransform((prev) => ({
      ...prev,
      x: dragStateRef.current.origX + dx,
      y: dragStateRef.current.origY + dy,
    }));
  };

  const handleMouseUp = () => {
    dragStateRef.current.dragging = false;
  };

  const matchedCount = nodeLineMap.size;

  return (
    <div className="flow-panel">
      <div className="flow-panel-header">
        <div className="flow-mode-tabs">
          <button
            className={`flow-mode-btn ${sourceMode === 'cfg' ? 'active' : ''}`}
            onClick={() => onChangeSourceMode('cfg')}
            title="Auto-extracted Control Flow Graph (C/C++/Python)"
          >
            <GitFork size={13} />
            <span>Auto CFG</span>
          </button>
          <button
            className={`flow-mode-btn ${sourceMode === 'repo-mermaid' ? 'active' : ''}`}
            onClick={() => onChangeSourceMode('repo-mermaid')}
            title="Mermaid diagrams scanned from repo (.mmd / .md)"
          >
            <Network size={13} />
            <span>Repo Mermaid ({repoMermaidItems.length})</span>
          </button>
        </div>

        <div className="flow-toolbar-actions">
          {sourceMode === 'cfg' && (
            <button
              className={`icon-btn ${autoFollowFn ? 'active-accent' : ''}`}
              onClick={() => setAutoFollowFn((v) => !v)}
              title={
                autoFollowFn
                  ? 'Auto-follow active function (ON) — click to pin'
                  : 'Function pinned — click to re-enable auto-follow'
              }
            >
              {autoFollowFn ? <Unlock size={13} /> : <Lock size={13} />}
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => setTransform((p) => ({ ...p, scale: Math.min(3, p.scale * 1.2) }))}
            title="Zoom In"
          >
            <ZoomIn size={13} />
          </button>
          <button
            className="icon-btn"
            onClick={() => setTransform((p) => ({ ...p, scale: Math.max(0.25, p.scale * 0.82) }))}
            title="Zoom Out"
          >
            <ZoomOut size={13} />
          </button>
          <button className="icon-btn" onClick={fitToViewport} title="Fit Diagram to View">
            <Maximize2 size={13} />
          </button>
          <button
            className="icon-btn"
            onClick={() => centerActiveNode(activeNodeId)}
            title="Center Active Node"
            disabled={!activeNodeId}
          >
            <Crosshair size={13} />
          </button>
          <button
            className={`icon-btn ${showRawSource ? 'active-accent' : ''}`}
            onClick={() => setShowRawSource((v) => !v)}
            title="Toggle Raw Mermaid Source"
          >
            <Code2 size={13} />
          </button>
        </div>
      </div>

      {/* Sub-selector bar */}
      <div className="flow-selector-bar">
        {sourceMode === 'cfg' ? (
          cfgChoices.length > 0 ? (
            <>
              <select
                className="flow-select"
                value={activeCfg?.id ?? ''}
                onChange={(e) => {
                  setSelectedFnId(e.target.value);
                  setAutoFollowFn(false);
                }}
              >
                {cfgChoices.map((fn) => (
                  <option key={fn.id} value={fn.id}>
                    {fn.id === '__overview__'
                      ? fn.name
                      : `${fn.name}()  [L${fn.startLine}-L${fn.endLine}]`}
                  </option>
                ))}
              </select>
              <span className="flow-badge" title="Bidirectional line sync active">
                <Link2 size={11} />
                {matchedCount} nodes
              </span>
            </>
          ) : (
            <span className="flow-muted-hint">
              {relPath
                ? 'Open a .c / .h / .cpp / .py file for auto CFG, or switch to Repo Mermaid'
                : 'Open a source file to visualize control flow'}
            </span>
          )
        ) : repoMermaidItems.length > 0 ? (
          <>
            <select
              className="flow-select"
              value={activeRepoMermaid?.id ?? ''}
              onChange={(e) => onSelectRepoMermaidId(e.target.value)}
            >
              {repoMermaidItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.relPath}
                </option>
              ))}
            </select>
            <span
              className={`flow-badge ${matchedCount > 0 ? 'linked' : ''}`}
              title="Nodes matched to symbols/lines in current open file"
            >
              <Link2 size={11} />
              {matchedCount} linked
            </span>
            {activeRepoMermaid && onOpenMermaidSource && (
              <button
                className="flow-mini-link"
                onClick={() =>
                  onOpenMermaidSource(activeRepoMermaid.relPath, activeRepoMermaid.startLine)
                }
                title={`Open ${activeRepoMermaid.relPath}`}
              >
                Source
              </button>
            )}
          </>
        ) : (
          <span className="flow-muted-hint">
            No .mmd or Markdown Mermaid blocks found in this repository
          </span>
        )}
      </div>

      {/* Interactive Pan/Zoom Canvas */}
      {showRawSource ? (
        <pre className="flow-raw-source">{activeMermaidCode || '// No Mermaid diagram active'}</pre>
      ) : (
        <div
          className="flow-canvas-viewport"
          ref={viewportRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
        >
          {renderError ? (
            <div className="flow-error-box">
              <div className="flow-error-title">Mermaid Render Notice</div>
              <pre className="flow-error-msg">{renderError}</pre>
            </div>
          ) : svgMarkup ? (
            <div
              className="flow-canvas-stage"
              ref={svgHostRef}
              style={{
                transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
              }}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <div className="flow-empty-state">
              <GitFork size={28} strokeWidth={1.3} />
              <div>
                {sourceMode === 'cfg'
                  ? 'Open a C/C++ or Python file to generate its live Control Flow Graph'
                  : 'Select a repository Mermaid diagram to link with your code'}
              </div>
              <div className="flow-empty-sub">
                Drag to pan · Scroll to zoom · Click any highlighted node to jump in Monaco
              </div>
            </div>
          )}

          <div className="flow-zoom-pill">{Math.round(transform.scale * 100)}%</div>
        </div>
      )}
    </div>
  );
};
