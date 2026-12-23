import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Files,
  FolderOpen,
  Ghost,
  GitBranch,
  GitCompare,
  HelpCircle,
  Keyboard,
  LocateFixed,
  MessageSquareCode,
  MessageSquarePlus,
  Minus,
  Network,
  PanelLeft,
  PanelRight,
  PanelTop,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Square,
  X,
} from 'lucide-react';
import type {
  FileTreeNode,
  GitCommitFile,
  GitCommitInfo,
  GitFileChange,
  GitStatusResult,
  RepoInfo,
  RepoMermaidItem,
  ReviewNote,
  ReviewTag,
} from '../shared/types';
import { DEMO_REPO_ROOT } from './data/demoWorkspace';
import {
  extractFileControlFlow,
  findEnclosingFunctionName,
  type FileCfgResult,
} from './engine/cfgParser';
import { parseUnifiedDiff, type ParsedUnifiedDiff } from './engine/diffParser';
import {
  activateNextGhostSegment,
  computeGhostStats,
  createGhostState,
  markGhostFakeSaved,
  moveGhostCursorToLine,
  revealAllGhost,
  selectGhostSegment,
  setCustomGhostRange,
  setGhostPreviewLines,
  stepGhostBackspace,
  stepGhostChar,
  stepGhostEnter,
  stepGhostTabAcceptLine,
  stepGhostTabChunk,
  type GhostTypingState,
} from './engine/ghostEngine';
import {
  GhostMonacoEditor,
  type EditorInteractionMode,
  type JumpRequest,
  type RealLineRange,
} from './components/GhostMonacoEditor';
import { MermaidFlowPanel, type FlowSourceMode } from './components/MermaidFlowPanel';
import { QuickOpenModal } from './components/QuickOpenModal';
import { ReviewNotePopover } from './components/ReviewNotePopover';
import { ShortcutsModal } from './components/ShortcutsModal';
import {
  ExplorerView,
  FileTypeIcon,
  GitDiffView,
  RepoMermaidView,
  ReviewNotesView,
} from './components/SidebarPanels';
import { WelcomeView } from './components/WelcomeView';
import {
  detectMonacoLanguage,
  extractCodeSnippet,
  flattenFileTree,
  getDisplayLanguageLabel,
  repoClient,
} from './utils/repoClient';

type SidebarTab = 'explorer' | 'git' | 'mermaid' | 'notes';
type FlowLayoutMode = 'auto' | 'horizontal' | 'vertical';

interface OpenEditorTab {
  id: string;
  relPath: string;
  title: string;
  content: string;
  language: string;
  eol: 'LF' | 'CRLF';
  encoding: string;
  isBinary: boolean;
  truncated: boolean;
  commitHash?: string;
  mode: EditorInteractionMode;
  previousGhostMode: 'ghost' | 'diff-ghost';
  ghostState: GhostTypingState;
  parsedDiff: ParsedUnifiedDiff | null;
  cfgResult: FileCfgResult;
  activeLine: number;
  activeCol: number;
}

const RECENT_STORAGE_KEY = 'user-vs-agent:recent-folders';

function loadRecentFolders(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentFolder(folderPath: string): string[] {
  if (folderPath === DEMO_REPO_ROOT) return loadRecentFolders();
  const prev = loadRecentFolders().filter((p) => p !== folderPath);
  const next = [folderPath, ...prev].slice(0, 6);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export const App: React.FC = () => {
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [recentFolders, setRecentFolders] = useState<string[]>(() => loadRecentFolders());
  const [fileTree, setFileTree] = useState<FileTreeNode[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatusResult>({
    isGitRepo: false,
    branch: null,
    ahead: 0,
    behind: 0,
    changes: [],
  });
  const [gitCommits, setGitCommits] = useState<GitCommitInfo[]>([]);
  const [commitFilesCache, setCommitFilesCache] = useState<Record<string, GitCommitFile[]>>({});
  const [repoMermaidItems, setRepoMermaidItems] = useState<RepoMermaidItem[]>([]);

  // Workbench UI state
  const [activeSidebar, setActiveSidebar] = useState<SidebarTab>('explorer');
  const [windowWidth, setWindowWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [workbenchWidth, setWorkbenchWidth] = useState<number>(960);
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 820 : true,
  );
  const [sidebarWidth, setSidebarWidth] = useState(250);
  const [flowVisible, setFlowVisible] = useState(true);
  const [flowLayoutMode, setFlowLayoutMode] = useState<FlowLayoutMode>('auto');
  const [flowWidthPct, setFlowWidthPct] = useState(37);
  const [flowHeightPct, setFlowHeightPct] = useState(36);
  const [flowSourceMode, setFlowSourceMode] = useState<FlowSourceMode>('cfg');
  const [selectedRepoMermaidId, setSelectedRepoMermaidId] = useState<string | null>(null);
  const [showDeletedLines, setShowDeletedLines] = useState(true);

  const prevCompactRef = useRef<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 820 : false,
  );
  const isSidebarOverlay = windowWidth < 820;
  const isStackedFlow =
    flowLayoutMode === 'vertical' ||
    (flowLayoutMode === 'auto' && workbenchWidth > 0 && workbenchWidth < 780);
  const effectiveSidebarWidth = isSidebarOverlay
    ? Math.min(280, Math.max(200, windowWidth - 56))
    : Math.min(sidebarWidth, Math.max(150, Math.floor(windowWidth * 0.34)));

  // Tabs & editor state
  const [tabs, setTabs] = useState<OpenEditorTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<JumpRequest | null>(null);
  const [selectedRange, setSelectedRange] = useState<RealLineRange | null>(null);

  // In-memory review notes (never written to target repository!)
  const [reviewNotes, setReviewNotes] = useState<ReviewNote[]>([]);
  const [noteComposer, setNoteComposer] = useState<{
    relPath: string;
    lineNumber: number;
  } | null>(null);

  // Modals & transient animations
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [shortcutsVisible, setShortcutsVisible] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [fakeSaveToast, setFakeSaveToast] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);

  const workbenchMainRef = useRef<HTMLDivElement | null>(null);
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const allFlatFiles = useMemo(() => flattenFileTree(fileTree), [fileTree]);

  const gitChangesMap = useMemo(() => {
    const map = new Map<string, GitFileChange>();
    for (const chg of gitStatus.changes) {
      map.set(chg.relPath, chg);
    }
    return map;
  }, [gitStatus.changes]);

  // Sync Electron window maximize state & responsive viewport dimensions
  useEffect(() => {
    const bridge = window.userVsAgent;
    if (!bridge) return;
    bridge.windowIsMaximized().then(setIsMaximized).catch(() => {});
    return bridge.onMaximizedChange(setIsMaximized);
  }, []);

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setWindowWidth(w);
      const nowCompact = w < 820;
      if (nowCompact !== prevCompactRef.current) {
        prevCompactRef.current = nowCompact;
        // Auto-collapse sidebar when snapping to half/narrow screen so editor+flow stay spacious
        if (nowCompact) {
          setSidebarVisible(false);
        }
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const el = workbenchMainRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWorkbenchWidth(Math.round(entry.contentRect.width));
      }
    });
    ro.observe(el);
    setWorkbenchWidth(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);

  // Sync window title & reset editor selection when active tab changes
  useEffect(() => {
    setSelectedRange(null);
  }, [activeTabId]);

  useEffect(() => {
    if (activeTab && repo) {
      document.title = `${activeTab.title} — ${repo.name} — User VS Agent`;
    } else if (repo) {
      document.title = `${repo.name} — User VS Agent`;
    } else {
      document.title = 'User VS Agent';
    }
  }, [activeTab, repo]);

  // Load repository metadata & tree (strictly read-only)
  const loadRepository = useCallback(async (repoInfo: RepoInfo) => {
    setRepo(repoInfo);
    if (!repoInfo.isDemo) {
      setRecentFolders(saveRecentFolder(repoInfo.rootPath));
    }
    setTabs([]);
    setActiveTabId(null);
    setCommitFilesCache({});

    const [tree, status, commits, mermaidItems] = await Promise.all([
      repoClient.readTree(repoInfo.rootPath),
      repoClient.gitStatus(repoInfo.rootPath),
      repoClient.gitLog(repoInfo.rootPath, 20),
      repoClient.scanMermaidFiles(repoInfo.rootPath),
    ]);

    setFileTree(tree);
    setGitStatus(status);
    setGitCommits(commits);
    setRepoMermaidItems(mermaidItems);
    setSelectedRepoMermaidId(mermaidItems[0]?.id ?? null);
  }, []);

  const refreshCurrentRepo = useCallback(async () => {
    if (!repo) return;
    const [tree, status, commits, mermaidItems] = await Promise.all([
      repoClient.readTree(repo.rootPath),
      repoClient.gitStatus(repo.rootPath),
      repoClient.gitLog(repo.rootPath, 20),
      repoClient.scanMermaidFiles(repo.rootPath),
    ]);
    setFileTree(tree);
    setGitStatus(status);
    setGitCommits(commits);
    setRepoMermaidItems(mermaidItems);
  }, [repo]);

  const handleSelectFolder = useCallback(async () => {
    setFileMenuOpen(false);
    const selected = await repoClient.selectFolder();
    if (selected) {
      await loadRepository(selected);
    }
  }, [loadRepository]);

  const handleOpenRecentFolder = useCallback(
    async (folderPath: string) => {
      const info = await repoClient.openFolder(folderPath);
      if (info) {
        await loadRepository(info);
      }
    },
    [loadRepository],
  );

  // Open a file into a tab (normal Ghost mode or Diff Ghost mode)
  const openFileTab = useCallback(
    async (
      relPath: string,
      options?: {
        preferDiffGhost?: boolean;
        commitHash?: string;
        jumpToLine?: number;
        repoOverride?: RepoInfo;
      },
    ) => {
      const targetRepo = options?.repoOverride ?? repo;
      if (!targetRepo) return;

      const tabId = options?.commitHash ? `${relPath}@${options.commitHash}` : relPath;
      const existing = tabs.find((t) => t.id === tabId);

      if (existing && !options?.preferDiffGhost) {
        setActiveTabId(tabId);
        if (options?.jumpToLine) {
          setJumpRequest({ lineNumber: options.jumpToLine, nonce: Date.now() });
        }
        return;
      }

      try {
        const fileData = options?.commitHash
          ? await repoClient.readFileAtCommit(targetRepo.rootPath, options.commitHash, relPath)
          : await repoClient.readFile(targetRepo.rootPath, relPath);

        let parsedDiff: ParsedUnifiedDiff | null = null;
        if (options?.commitHash) {
          const diffRes = await repoClient.gitCommitDiff(
            targetRepo.rootPath,
            options.commitHash,
            relPath,
          );
          parsedDiff = parseUnifiedDiff(diffRes.diffText);
        } else if (options?.preferDiffGhost || gitChangesMap.has(relPath)) {
          const diffRes = await repoClient.gitDiff(targetRepo.rootPath, relPath, 'head');
          const parsed = parseUnifiedDiff(diffRes.diffText);
          if (parsed.addedLines.size > 0 || parsed.deletedBlocks.length > 0) {
            parsedDiff = parsed;
          }
        }

        const useDiffGhost = Boolean(
          options?.preferDiffGhost && parsedDiff && parsedDiff.addedLines.size > 0,
        );
        const initialMode: EditorInteractionMode = fileData.isBinary
          ? 'browse'
          : useDiffGhost
            ? 'diff-ghost'
            : 'ghost';

        const cfgResult = extractFileControlFlow(relPath, fileData.content);
        const baseGhostState = createGhostState(fileData.content, {
          diffAddedLines: useDiffGhost && parsedDiff ? parsedDiff.addedLines : null,
          diffHunks: useDiffGhost && parsedDiff ? parsedDiff.hunks : undefined,
          functions: cfgResult.functions,
          previewLines: 2,
        });
        const ghostState = options?.jumpToLine
          ? moveGhostCursorToLine(baseGhostState, options.jumpToLine)
          : baseGhostState;
        const baseName = relPath.split('/').pop() ?? relPath;
        const title = options?.commitHash
          ? `${baseName} (${options.commitHash.slice(0, 7)})`
          : baseName;

        const newTab: OpenEditorTab = {
          id: tabId,
          relPath,
          title,
          content: fileData.isBinary
            ? `// Binary file (${fileData.size} bytes) — preview disabled in read-only mode.`
            : fileData.content,
          language: fileData.isBinary ? 'plaintext' : detectMonacoLanguage(relPath),
          eol: fileData.eol,
          encoding: fileData.encoding,
          isBinary: fileData.isBinary,
          truncated: fileData.truncated,
          commitHash: options?.commitHash,
          mode: initialMode,
          previousGhostMode: useDiffGhost ? 'diff-ghost' : 'ghost',
          ghostState,
          parsedDiff,
          cfgResult,
          activeLine: options?.jumpToLine ?? ghostState.cursorLine,
          activeCol: ghostState.cursorCol,
        };

        setTabs((prev) => {
          const idx = prev.findIndex((t) => t.id === tabId);
          if (idx >= 0) {
            const next = prev.slice();
            next[idx] = newTab;
            return next;
          }
          return [...prev, newTab];
        });
        setActiveTabId(tabId);

        // Automatically show CFG if C/C++/Python file has functions
        if (cfgResult.supported && cfgResult.functions.length > 0) {
          setFlowSourceMode('cfg');
        }

        if (options?.jumpToLine) {
          setJumpRequest({ lineNumber: options.jumpToLine, nonce: Date.now() });
        }
      } catch (err) {
        console.error('Failed to read file:', err);
      }
    },
    [gitChangesMap, repo, tabs],
  );

  const handleOpenDemo = useCallback(async () => {
    setFileMenuOpen(false);
    const demoInfo = await repoClient.openFolder(DEMO_REPO_ROOT);
    if (!demoInfo) return;
    await loadRepository(demoInfo);
    await openFileTab('src/job_scheduler.c', { repoOverride: demoInfo });
  }, [loadRepository, openFileTab]);

  // Update active tab helper
  const updateActiveTab = useCallback(
    (updater: (tab: OpenEditorTab) => OpenEditorTab) => {
      if (!activeTabId) return;
      setTabs((prev) => prev.map((t) => (t.id === activeTabId ? updater(t) : t)));
    },
    [activeTabId],
  );

  // Ghost-Typing interaction callbacks
  const handleGhostChar = useCallback(() => {
    updateActiveTab((tab) => {
      const next = stepGhostChar(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleGhostEnter = useCallback(() => {
    updateActiveTab((tab) => {
      const next = stepGhostEnter(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleGhostTab = useCallback(() => {
    updateActiveTab((tab) => {
      const next = stepGhostTabChunk(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleGhostTabLine = useCallback(() => {
    updateActiveTab((tab) => {
      const next = stepGhostTabAcceptLine(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleGhostBackspace = useCallback(() => {
    updateActiveTab((tab) => {
      const next = stepGhostBackspace(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleToggleBrowse = useCallback(() => {
    updateActiveTab((tab) => {
      if (tab.mode === 'browse') {
        return { ...tab, mode: tab.previousGhostMode };
      }
      return { ...tab, previousGhostMode: tab.mode, mode: 'browse' };
    });
  }, [updateActiveTab]);

  const handleSwitchMode = useCallback(
    (targetMode: EditorInteractionMode) => {
      updateActiveTab((tab) => {
        if (targetMode === 'browse') {
          return {
            ...tab,
            previousGhostMode: tab.mode === 'browse' ? tab.previousGhostMode : tab.mode,
            mode: 'browse',
          };
        }
        if (targetMode === 'diff-ghost') {
          if (!tab.parsedDiff || tab.parsedDiff.addedLines.size === 0) return tab;
          const nextGhost = createGhostState(tab.content, {
            diffAddedLines: tab.parsedDiff.addedLines,
            diffHunks: tab.parsedDiff.hunks,
            previewLines: tab.ghostState.previewLines,
          });
          return {
            ...tab,
            mode: 'diff-ghost',
            previousGhostMode: 'diff-ghost',
            ghostState: nextGhost,
            activeLine: nextGhost.cursorLine,
            activeCol: nextGhost.cursorCol,
          };
        }
        // Focused-segment ghost over normal code
        const nextGhost =
          tab.mode === 'diff-ghost'
            ? createGhostState(tab.content, {
                functions: tab.cfgResult.functions,
                previewLines: tab.ghostState.previewLines,
              })
            : tab.ghostState;
        return {
          ...tab,
          mode: 'ghost',
          previousGhostMode: 'ghost',
          ghostState: nextGhost,
          activeLine: nextGhost.cursorLine,
          activeCol: nextGhost.cursorCol,
        };
      });
    },
    [updateActiveTab],
  );

  const handleTogglePreviewLines = useCallback(() => {
    updateActiveTab((tab) => ({
      ...tab,
      ghostState: setGhostPreviewLines(
        tab.ghostState,
        tab.ghostState.previewLines === 2 ? 1 : 2,
      ),
    }));
  }, [updateActiveTab]);

  const handleNextGhostSegment = useCallback(() => {
    updateActiveTab((tab) => {
      const next = activateNextGhostSegment(tab.ghostState);
      return {
        ...tab,
        ghostState: next,
        activeLine: next.cursorLine,
        activeCol: next.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleSelectGhostSegment = useCallback(
    (segmentIndex: number) => {
      updateActiveTab((tab) => {
        const next = selectGhostSegment(tab.ghostState, segmentIndex);
        return {
          ...tab,
          mode: tab.mode === 'browse' ? tab.previousGhostMode : tab.mode,
          ghostState: next,
          activeLine: next.cursorLine,
          activeCol: next.cursorCol,
        };
      });
    },
    [updateActiveTab],
  );

  const handleGhostCustomRange = useCallback(
    (startLine: number, endLine?: number, customLabel?: string) => {
      setSelectedRange(null);
      updateActiveTab((tab) => {
        const next = setCustomGhostRange(tab.ghostState, startLine, endLine, customLabel);
        return {
          ...tab,
          mode: 'ghost',
          previousGhostMode: 'ghost',
          ghostState: next,
          activeLine: next.cursorLine,
          activeCol: next.cursorCol,
        };
      });
    },
    [updateActiveTab],
  );

  const handleGhostCurrentFunction = useCallback(
    (lineNumber: number) => {
      if (!activeTab) return;
      const fn = activeTab.cfgResult.functions.find(
        (f) => lineNumber >= f.startLine && lineNumber <= f.endLine,
      );
      if (fn) {
        const bodyStart = fn.endLine - fn.startLine >= 2 ? fn.startLine + 1 : fn.startLine;
        const bodyEnd = fn.endLine - fn.startLine >= 2 ? fn.endLine - 1 : fn.endLine;
        handleGhostCustomRange(bodyStart, bodyEnd, `${fn.name}()`);
      } else {
        handleGhostCustomRange(lineNumber);
      }
    },
    [activeTab, handleGhostCustomRange],
  );

  const handleResetGhost = useCallback(() => {
    updateActiveTab((tab) => {
      const useDiff = tab.mode === 'diff-ghost' && tab.parsedDiff && tab.parsedDiff.addedLines.size > 0;
      const resetState = createGhostState(tab.content, {
        diffAddedLines: useDiff ? tab.parsedDiff!.addedLines : null,
        diffHunks: useDiff ? tab.parsedDiff!.hunks : undefined,
        functions: tab.cfgResult.functions,
        previewLines: tab.ghostState.previewLines,
      });
      return {
        ...tab,
        ghostState: resetState,
        activeLine: resetState.cursorLine,
        activeCol: resetState.cursorCol,
      };
    });
  }, [updateActiveTab]);

  const handleRevealAll = useCallback(() => {
    updateActiveTab((tab) => ({
      ...tab,
      ghostState: revealAllGhost(tab.ghostState),
    }));
  }, [updateActiveTab]);

  const handleFakeSave = useCallback(() => {
    if (!activeTabId) return;
    updateActiveTab((tab) => ({
      ...tab,
      ghostState: markGhostFakeSaved(tab.ghostState),
    }));
    setFakeSaveToast('Saved (Simulated · Physical Read-Only)');
    window.setTimeout(() => {
      setFakeSaveToast((cur) =>
        cur === 'Saved (Simulated · Physical Read-Only)' ? null : cur,
      );
    }, 1800);
  }, [activeTabId, updateActiveTab]);

  const handleCursorLineChange = useCallback(
    (lineNumber: number, column: number) => {
      updateActiveTab((tab) => {
        const nextGhost =
          tab.mode === 'browse' ? tab.ghostState : moveGhostCursorToLine(tab.ghostState, lineNumber);
        return {
          ...tab,
          ghostState: nextGhost,
          activeLine: lineNumber,
          activeCol: column,
        };
      });
    },
    [updateActiveTab],
  );

  const handleJumpToLine = useCallback(
    (lineNumber: number) => {
      updateActiveTab((tab) => {
        const nextGhost = moveGhostCursorToLine(tab.ghostState, lineNumber);
        return {
          ...tab,
          ghostState: nextGhost,
          activeLine: lineNumber,
          activeCol: nextGhost.cursorCol,
        };
      });
      setJumpRequest({ lineNumber, nonce: Date.now() });
    },
    [updateActiveTab],
  );

  const handleCloseTab = useCallback(
    (tabId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const fallback = next[Math.max(0, idx - 1)] ?? next[0] ?? null;
          setActiveTabId(fallback ? fallback.id : null);
        }
        return next;
      });
    },
    [activeTabId],
  );

  // Review Notes handlers (strictly in-memory)
  const openNoteComposerForLine = useCallback(
    (lineNumber: number) => {
      if (!activeTab) return;
      setNoteComposer({ relPath: activeTab.relPath, lineNumber });
    },
    [activeTab],
  );

  const handleSaveReviewNote = useCallback(
    (tag: ReviewTag, comment: string, editingNoteId?: string) => {
      if (!noteComposer || !activeTab || !repo) return;
      const snippet = extractCodeSnippet(activeTab.content, noteComposer.lineNumber, 2);
      const fnName = findEnclosingFunctionName(activeTab.cfgResult, noteComposer.lineNumber);

      setReviewNotes((prev) => {
        if (editingNoteId) {
          return prev.map((n) =>
            n.id === editingNoteId
              ? { ...n, tag, comment, codeSnippet: snippet, functionName: fnName }
              : n,
          );
        }
        const newNote: ReviewNote = {
          id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          repoRoot: repo.rootPath,
          relPath: noteComposer.relPath,
          lineNumber: noteComposer.lineNumber,
          functionName: fnName,
          tag,
          comment,
          codeSnippet: snippet,
          createdAt: Date.now(),
        };
        return [...prev, newNote];
      });
    },
    [activeTab, noteComposer, repo],
  );

  const handleDeleteReviewNote = useCallback((noteId: string) => {
    setReviewNotes((prev) => prev.filter((n) => n.id !== noteId));
  }, []);

  const handleJumpToReviewNote = useCallback(
    async (note: ReviewNote) => {
      if (activeTab?.relPath === note.relPath) {
        handleJumpToLine(note.lineNumber);
      } else {
        await openFileTab(note.relPath, { jumpToLine: note.lineNumber });
      }
    },
    [activeTab?.relPath, handleJumpToLine, openFileTab],
  );

  const handleLoadCommitFiles = useCallback(
    async (commitHash: string) => {
      if (!repo) return;
      const files = await repoClient.gitCommitFiles(repo.rootPath, commitHash);
      setCommitFilesCache((prev) => ({ ...prev, [commitHash]: files }));
    },
    [repo],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl) return;
      const key = e.key.toLowerCase();

      if (key === 'p' && !e.shiftKey) {
        e.preventDefault();
        if (repo) setQuickOpenVisible((v) => !v);
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        handleSelectFolder();
      } else if (key === 'b' && !e.shiftKey) {
        e.preventDefault();
        setSidebarVisible((v) => !v);
      } else if (key === 'j' && !e.shiftKey) {
        e.preventDefault();
        setFlowVisible((v) => !v);
      } else if (key === 's' && !e.shiftKey) {
        e.preventDefault();
        handleFakeSave();
      } else if (e.shiftKey && key === 'e') {
        e.preventDefault();
        setActiveSidebar('explorer');
        setSidebarVisible(true);
      } else if (e.shiftKey && key === 'g') {
        e.preventDefault();
        setActiveSidebar('git');
        setSidebarVisible(true);
      } else if (e.shiftKey && key === 'm') {
        e.preventDefault();
        setActiveSidebar('mermaid');
        setSidebarVisible(true);
      } else if (e.shiftKey && key === 'r') {
        e.preventDefault();
        setActiveSidebar('notes');
        setSidebarVisible(true);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [handleFakeSave, handleSelectFolder, repo]);

  // Resizable Sidebar splitter
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const origW = effectiveSidebarWidth;
    const maxW = Math.max(180, Math.min(460, Math.floor(window.innerWidth * 0.45)));
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(Math.max(150, Math.min(maxW, origW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Resizable Flowchart / Editor splitter (horizontal or vertical depending on layout)
  const startFlowResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const host = workbenchMainRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      if (isStackedFlow) {
        const pct = ((ev.clientY - rect.top) / rect.height) * 100;
        setFlowHeightPct(Math.max(18, Math.min(72, pct)));
      } else {
        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
        setFlowWidthPct(Math.max(20, Math.min(65, pct)));
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const cycleFlowLayout = () => {
    setFlowLayoutMode((prev) => {
      if (prev === 'auto') return isStackedFlow ? 'horizontal' : 'vertical';
      if (prev === 'vertical') return 'horizontal';
      return 'auto';
    });
  };

  const repoNotes = useMemo(
    () => (repo ? reviewNotes.filter((n) => n.repoRoot === repo.rootPath) : []),
    [repo, reviewNotes],
  );

  const activeTabNotes = useMemo(
    () => (activeTab ? repoNotes.filter((n) => n.relPath === activeTab.relPath) : []),
    [activeTab, repoNotes],
  );

  const activeGhostStats = useMemo(
    () => (activeTab ? computeGhostStats(activeTab.ghostState) : null),
    [activeTab],
  );

  const activeFunctionName = useMemo(
    () =>
      activeTab ? findEnclosingFunctionName(activeTab.cfgResult, activeTab.activeLine) : undefined,
    [activeTab],
  );

  const toggleActivityTab = (tab: SidebarTab) => {
    if (activeSidebar === tab && sidebarVisible) {
      setSidebarVisible(false);
    } else {
      setActiveSidebar(tab);
      setSidebarVisible(true);
    }
  };

  return (
    <div className="vscode-shell" onClick={() => fileMenuOpen && setFileMenuOpen(false)}>
      {/* ======================== 1. Custom VS Code Dark+ Title Bar ======================== */}
      <header className="titlebar">
        <div className="titlebar-left">
          <div className="titlebar-app-icon" title="User VS Agent (Physical Read-Only)">
            <Keyboard size={15} color="#3794ff" />
          </div>

          <div className="titlebar-menus">
            <div className="menu-wrapper" onClick={(e) => e.stopPropagation()}>
              <button
                className={`menu-btn ${fileMenuOpen ? 'open' : ''}`}
                onClick={() => setFileMenuOpen((v) => !v)}
              >
                File
              </button>
              {fileMenuOpen && (
                <div className="dropdown-menu">
                  <button className="dropdown-item" onClick={handleSelectFolder}>
                    <FolderOpen size={13} />
                    <span>Open Folder...</span>
                    <kbd>Ctrl+O</kbd>
                  </button>
                  <button className="dropdown-item" onClick={handleOpenDemo}>
                    <Play size={13} />
                    <span>Open Built-in Sample Repo</span>
                  </button>
                  <div className="dropdown-sep" />
                  <button
                    className="dropdown-item"
                    disabled={!activeTab}
                    onClick={() => {
                      setFileMenuOpen(false);
                      handleFakeSave();
                    }}
                  >
                    <Check size={13} />
                    <span>Fake Save (Read-Only)</span>
                    <kbd>Ctrl+S</kbd>
                  </button>
                  <button
                    className="dropdown-item"
                    disabled={!activeTab}
                    onClick={() => {
                      setFileMenuOpen(false);
                      if (activeTab) handleCloseTab(activeTab.id);
                    }}
                  >
                    <X size={13} />
                    <span>Close Active Tab</span>
                  </button>
                  <div className="dropdown-sep" />
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setFileMenuOpen(false);
                      setSidebarVisible((v) => !v);
                    }}
                  >
                    <PanelLeft size={13} />
                    <span>Toggle Side Bar</span>
                    <kbd>Ctrl+B</kbd>
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setFileMenuOpen(false);
                      setFlowVisible((v) => !v);
                    }}
                  >
                    <PanelRight size={13} />
                    <span>Toggle Flowchart</span>
                    <kbd>Ctrl+J</kbd>
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setFileMenuOpen(false);
                      setShortcutsVisible(true);
                    }}
                  >
                    <HelpCircle size={13} />
                    <span>Shortcuts & Read-Only Info</span>
                  </button>
                </div>
              )}
            </div>
            <button
              className="menu-btn menu-secondary"
              onClick={() => setSidebarVisible((v) => !v)}
              title="Toggle Side Bar (Ctrl+B)"
            >
              View
            </button>
            <button
              className="menu-btn menu-secondary"
              onClick={() => repo && setQuickOpenVisible(true)}
              title="Quick Open File (Ctrl+P)"
            >
              Go
            </button>
            <button
              className="menu-btn menu-secondary"
              onClick={() => activeTab && openNoteComposerForLine(activeTab.activeLine)}
              title="Add Review Note (Ctrl+M)"
            >
              Review
            </button>
            <button
              className="menu-btn menu-secondary"
              onClick={() => setShortcutsVisible(true)}
            >
              Help
            </button>
          </div>
        </div>

        {/* Center Command Pill */}
        <div className="titlebar-center">
          <button
            className="command-center-pill"
            onClick={() => (repo ? setQuickOpenVisible(true) : handleSelectFolder())}
            title="Quick Open File (Ctrl+P)"
          >
            <Search size={12} color="#9d9d9d" className="shrink-0" />
            <span className="command-center-text">
              {repo ? `${repo.name} — User VS Agent` : 'User VS Agent (Open Folder or Demo)'}
            </span>
          </button>
        </div>

        {/* Right Layout Toggles + Windows Frame Controls */}
        <div className="titlebar-right">
          <button
            className={`titlebar-tool-btn ${sidebarVisible ? 'active' : ''}`}
            onClick={() => setSidebarVisible((v) => !v)}
            title="Toggle Primary Side Bar (Ctrl+B)"
          >
            <PanelLeft size={14} />
          </button>
          <button
            className={`titlebar-tool-btn ${flowVisible ? 'active' : ''}`}
            onClick={() => setFlowVisible((v) => !v)}
            title="Toggle Flowchart Panel (Ctrl+J)"
          >
            <PanelRight size={14} />
          </button>
          {flowVisible && (
            <button
              className={`titlebar-tool-btn ${flowLayoutMode !== 'auto' ? 'active' : ''}`}
              onClick={cycleFlowLayout}
              title={`Flowchart Split: ${
                flowLayoutMode === 'auto'
                  ? `Auto (${isStackedFlow ? 'Top/Bottom' : 'Left/Right'})`
                  : flowLayoutMode === 'vertical'
                    ? 'Top/Bottom (Stacked)'
                    : 'Left/Right (Side-by-Side)'
              } — click to switch`}
            >
              <PanelTop size={14} />
            </button>
          )}

          <div className="window-controls">
            <button
              className="win-btn"
              onClick={() => window.userVsAgent?.windowMinimize()}
              title="Minimize"
            >
              <Minus size={14} />
            </button>
            <button
              className="win-btn"
              onClick={() => window.userVsAgent?.windowMaximize()}
              title={isMaximized ? 'Restore' : 'Maximize'}
            >
              <Square size={11} />
            </button>
            <button
              className="win-btn win-close"
              onClick={() => window.userVsAgent?.windowClose()}
              title="Close"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* ======================== 2. Main IDE Body ======================== */}
      <div className="ide-body">
        {/* Activity Bar */}
        <aside className="activity-bar">
          <div className="activity-top">
            <button
              className={`activity-btn ${sidebarVisible && activeSidebar === 'explorer' ? 'active' : ''}`}
              onClick={() => toggleActivityTab('explorer')}
              title="Explorer (Ctrl+Shift+E)"
            >
              <Files size={21} strokeWidth={1.6} />
            </button>

            <button
              className={`activity-btn ${sidebarVisible && activeSidebar === 'git' ? 'active' : ''}`}
              onClick={() => toggleActivityTab('git')}
              title="Source Control & Diff Ghost (Ctrl+Shift+G)"
            >
              <GitBranch size={21} strokeWidth={1.6} />
              {gitStatus.changes.length > 0 && (
                <span className="activity-badge">{gitStatus.changes.length}</span>
              )}
            </button>

            <button
              className={`activity-btn ${sidebarVisible && activeSidebar === 'mermaid' ? 'active' : ''}`}
              onClick={() => toggleActivityTab('mermaid')}
              title="Repository Mermaid Diagrams (Ctrl+Shift+M)"
            >
              <Network size={21} strokeWidth={1.6} />
              {repoMermaidItems.length > 0 && (
                <span className="activity-badge badge-teal">{repoMermaidItems.length}</span>
              )}
            </button>

            <button
              className={`activity-btn ${sidebarVisible && activeSidebar === 'notes' ? 'active' : ''}`}
              onClick={() => toggleActivityTab('notes')}
              title="Review Notes & Copy for AI (Ctrl+Shift+R)"
            >
              <MessageSquareCode size={21} strokeWidth={1.6} />
              {repoNotes.length > 0 && (
                <span className="activity-badge badge-amber">{repoNotes.length}</span>
              )}
            </button>
          </div>

          <div className="activity-bottom">
            <button
              className="activity-btn"
              onClick={() => setShortcutsVisible(true)}
              title="Physical Read-Only Mode Active · View Shortcuts"
            >
              <ShieldCheck size={20} color="#4ec9b0" strokeWidth={1.7} />
            </button>
            <button
              className="activity-btn"
              onClick={() => setShortcutsVisible(true)}
              title="Keyboard Shortcuts & Help"
            >
              <HelpCircle size={20} strokeWidth={1.6} />
            </button>
          </div>
        </aside>

        {/* Primary Side Bar (docked on wide windows, floating drawer on narrow/half-screen) */}
        {sidebarVisible && (
          <>
            {isSidebarOverlay && (
              <div
                className="sidebar-overlay-backdrop"
                onClick={() => setSidebarVisible(false)}
              />
            )}
            <aside
              className={`primary-sidebar ${isSidebarOverlay ? 'overlay-mode' : ''}`}
              style={{ width: effectiveSidebarWidth }}
            >
              {!repo ? (
                <div className="sidebar-pane">
                  <div className="sidebar-header">
                    <span className="sidebar-title">EXPLORER</span>
                  </div>
                  <div className="sidebar-empty">
                    <p>No repository opened yet.</p>
                    <button
                      className="vscode-primary-btn full-width"
                      style={{ marginTop: 12 }}
                      onClick={handleSelectFolder}
                    >
                      Open Folder (Read-Only)
                    </button>
                    <button
                      className="vscode-secondary-btn full-width"
                      style={{ marginTop: 8 }}
                      onClick={handleOpenDemo}
                    >
                      Try Built-in Demo
                    </button>
                  </div>
                </div>
              ) : activeSidebar === 'explorer' ? (
                <ExplorerView
                  repoName={repo.name}
                  tree={fileTree}
                  activeRelPath={activeTab?.relPath ?? null}
                  gitChangesMap={gitChangesMap}
                  onOpenFile={(relPath) => {
                    openFileTab(relPath);
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                  onRefresh={refreshCurrentRepo}
                  onOpenFolder={handleSelectFolder}
                />
              ) : activeSidebar === 'git' ? (
                <GitDiffView
                  gitStatus={gitStatus}
                  commits={gitCommits}
                  commitFilesCache={commitFilesCache}
                  activeRelPath={activeTab?.relPath ?? null}
                  onRefresh={refreshCurrentRepo}
                  onOpenWorkingDiff={(relPath) => {
                    openFileTab(relPath, { preferDiffGhost: true });
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                  onLoadCommitFiles={handleLoadCommitFiles}
                  onOpenCommitFileDiff={(commitHash, relPath) => {
                    openFileTab(relPath, { preferDiffGhost: true, commitHash });
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                />
              ) : activeSidebar === 'mermaid' ? (
                <RepoMermaidView
                  items={repoMermaidItems}
                  selectedId={selectedRepoMermaidId}
                  onSelectDiagram={(item) => {
                    setSelectedRepoMermaidId(item.id);
                    setFlowSourceMode('repo-mermaid');
                    setFlowVisible(true);
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                  onOpenSourceFile={(relPath, startLine) => {
                    openFileTab(relPath, { jumpToLine: startLine });
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                  onRefresh={refreshCurrentRepo}
                />
              ) : (
                <ReviewNotesView
                  repoName={repo.name}
                  notes={repoNotes}
                  onJumpToNote={(note) => {
                    handleJumpToReviewNote(note);
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                  onDeleteNote={handleDeleteReviewNote}
                  onClearAll={() =>
                    setReviewNotes((prev) => prev.filter((n) => n.repoRoot !== repo.rootPath))
                  }
                  onAddNoteAtCurrentLine={() => {
                    if (activeTab) openNoteComposerForLine(activeTab.activeLine);
                    if (isSidebarOverlay) setSidebarVisible(false);
                  }}
                />
              )}
            </aside>
            {!isSidebarOverlay && <div className="splitter-v" onMouseDown={startSidebarResize} />}
          </>
        )}

        {/* Main Workbench: Flowchart + Monaco Editor (auto-stacks Top/Bottom in narrow/half-screen) */}
        <main
          className={`workbench-main ${isStackedFlow ? 'stacked' : ''}`}
          ref={workbenchMainRef}
        >
          {!repo ? (
            <WelcomeView
              recentFolders={recentFolders}
              onSelectFolder={handleSelectFolder}
              onOpenRecent={handleOpenRecentFolder}
              onOpenDemo={handleOpenDemo}
            />
          ) : (
            <>
              {/* Interactive Flowchart Pane */}
              {flowVisible && (
                <>
                  <section
                    className={`workbench-flow-pane ${isStackedFlow ? 'stacked' : ''}`}
                    style={
                      isStackedFlow
                        ? { height: `${flowHeightPct}%` }
                        : { width: `${flowWidthPct}%` }
                    }
                  >
                    <MermaidFlowPanel
                      relPath={activeTab?.relPath ?? null}
                      fileContent={activeTab?.content ?? ''}
                      cfgResult={activeTab?.cfgResult ?? null}
                      repoMermaidItems={repoMermaidItems}
                      sourceMode={flowSourceMode}
                      selectedRepoMermaidId={selectedRepoMermaidId}
                      activeLine={activeTab?.activeLine ?? 1}
                      onChangeSourceMode={setFlowSourceMode}
                      onSelectRepoMermaidId={setSelectedRepoMermaidId}
                      onJumpToLine={handleJumpToLine}
                      onOpenMermaidSource={(relPath, startLine) =>
                        openFileTab(relPath, { jumpToLine: startLine })
                      }
                    />
                  </section>
                  <div
                    className={isStackedFlow ? 'splitter-h' : 'splitter-v'}
                    onMouseDown={startFlowResize}
                  />
                </>
              )}

              {/* Right Editor Pane */}
              <section className="workbench-editor-pane">
                {/* Multi-Tab Bar */}
                <div className="editor-tabbar">
                  {tabs.map((tab) => {
                    const isActive = tab.id === activeTabId;
                    const isDirty = tab.ghostState.dirty;
                    return (
                      <div
                        key={tab.id}
                        className={`editor-tab ${isActive ? 'active' : ''}`}
                        onClick={() => setActiveTabId(tab.id)}
                        title={tab.relPath}
                      >
                        <FileTypeIcon name={tab.title} />
                        <span className="editor-tab-name">{tab.title}</span>
                        {tab.mode === 'diff-ghost' && (
                          <span className="tab-diff-pill">DIFF</span>
                        )}
                        <button
                          className={`editor-tab-close ${isDirty ? 'is-dirty' : ''}`}
                          onClick={(e) => handleCloseTab(tab.id, e)}
                          title={isDirty ? 'Unsaved Ghost Progress (Ctrl+S to Fake Save)' : 'Close'}
                        >
                          {isDirty ? <span className="dirty-dot" /> : <X size={13} />}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {activeTab ? (
                  <>
                    {/* Breadcrumbs + Ghost Controls Toolbar */}
                    <div className="editor-toolbar">
                      <div className="breadcrumbs">
                        {activeTab.relPath.split('/').map((seg, i, arr) => (
                          <React.Fragment key={`${seg}-${i}`}>
                            {i > 0 && <ChevronRight size={12} color="#6e6e6e" />}
                            <span className={i === arr.length - 1 ? 'crumb-file' : 'crumb-dir'}>
                              {seg}
                            </span>
                          </React.Fragment>
                        ))}
                        {activeFunctionName && (
                          <>
                            <ChevronRight size={12} color="#6e6e6e" />
                            <span className="crumb-fn">{activeFunctionName}()</span>
                          </>
                        )}
                      </div>

                      <div className="ghost-controls">
                        <div className="mode-pill-group">
                          <button
                            className={`mode-pill ${activeTab.mode === 'ghost' ? 'active' : ''}`}
                            onClick={() => handleSwitchMode('ghost')}
                            title="Shadow Ghost-Typing over full file"
                          >
                            <Ghost size={12} />
                            <span>Ghost</span>
                          </button>
                          {activeTab.parsedDiff && activeTab.parsedDiff.addedLines.size > 0 && (
                            <button
                              className={`mode-pill ${activeTab.mode === 'diff-ghost' ? 'active diff' : ''}`}
                              onClick={() => handleSwitchMode('diff-ghost')}
                              title="Ghost-Typing only on Git Diff changed lines"
                            >
                              <GitCompare size={12} />
                              <span>
                                Diff ({activeTab.parsedDiff.totalAdded}+/
                                {activeTab.parsedDiff.totalDeleted}-)
                              </span>
                            </button>
                          )}
                          <button
                            className={`mode-pill ${activeTab.mode === 'browse' ? 'active browse' : ''}`}
                            onClick={() => handleSwitchMode('browse')}
                            title="Normal Read-Only Browse (Esc)"
                          >
                            <Eye size={12} />
                            <span>Browse</span>
                          </button>
                        </div>

                        {activeTab.parsedDiff && activeTab.parsedDiff.deletedBlocks.length > 0 && (
                          <button
                            className={`toolbar-mini-btn ${showDeletedLines ? 'active' : ''}`}
                            onClick={() => setShowDeletedLines((v) => !v)}
                            title="Toggle inline deleted lines from Git Diff"
                          >
                            {showDeletedLines ? <Eye size={12} /> : <EyeOff size={12} />}
                            <span>Del</span>
                          </button>
                        )}

                        {activeTab.ghostState.segments.length > 0 && (
                          <select
                            className="ghost-block-select"
                            value={activeTab.ghostState.activeSegmentIndex}
                            onChange={(e) => handleSelectGhostSegment(Number(e.target.value))}
                            title="Choose which code block / function / diff hunk to Ghost-Type"
                          >
                            {activeTab.ghostState.segments.map((seg, idx) => (
                              <option key={`${seg.startLine}-${seg.endLine}-${idx}`} value={idx}>
                                {seg.label}
                              </option>
                            ))}
                          </select>
                        )}

                        <button
                          className={`toolbar-mini-btn keep-label ghost-pick-btn ${
                            selectedRange ? 'has-selection' : ''
                          }`}
                          onClick={() => {
                            if (selectedRange) {
                              handleGhostCustomRange(
                                selectedRange.startLine,
                                selectedRange.endLine,
                              );
                            } else {
                              handleGhostCustomRange(activeTab.activeLine);
                            }
                          }}
                          title={
                            selectedRange
                              ? `Ghost-Type selected lines L${selectedRange.startLine}-L${selectedRange.endLine} (Alt+G)`
                              : `Start a focused Ghost-Typing block at current line L${activeTab.activeLine} (Alt+G)`
                          }
                        >
                          <LocateFixed size={12} />
                          <span>
                            {selectedRange
                              ? `Ghost L${selectedRange.startLine}-${selectedRange.endLine}`
                              : 'Ghost Here'}
                          </span>
                        </button>

                        {activeTab.mode !== 'browse' && (
                          <>
                            <button
                              className="toolbar-mini-btn keep-label"
                              onClick={handleTogglePreviewLines}
                              title={`Copilot Ghost Preview: ${
                                activeTab.ghostState.previewLines === 1
                                  ? 'Current line only (1L)'
                                  : 'Current + next line (2L)'
                              } — click to toggle`}
                            >
                              <span>{activeTab.ghostState.previewLines}L</span>
                            </button>
                            {activeTab.ghostState.segments.length > 1 && (
                              <button
                                className="toolbar-mini-btn"
                                onClick={handleNextGhostSegment}
                                title={`Jump to next focused block (${
                                  activeTab.ghostState.activeSegmentIndex + 1
                                }/${activeTab.ghostState.segments.length})`}
                              >
                                <SkipForward size={12} />
                                <span>Next</span>
                              </button>
                            )}
                            <button
                              className="toolbar-mini-btn"
                              onClick={handleResetGhost}
                              title="Reset active block Ghost Text"
                            >
                              <RotateCcw size={12} />
                            </button>
                            <button
                              className="toolbar-mini-btn"
                              onClick={handleRevealAll}
                              title="Reveal current block"
                            >
                              <Check size={12} />
                              <span>Reveal</span>
                            </button>
                          </>
                        )}

                        <button
                          className="toolbar-mini-btn note-btn"
                          onClick={() => openNoteComposerForLine(activeTab.activeLine)}
                          title="Add Review Note at current line (Ctrl+M)"
                        >
                          <MessageSquarePlus size={12} />
                          <span>Note</span>
                        </button>
                      </div>
                    </div>

                    {/* Monaco Editor */}
                    <div className="editor-canvas-wrapper">
                      <GhostMonacoEditor
                        tabId={activeTab.id}
                        content={activeTab.content}
                        language={activeTab.language}
                        mode={activeTab.mode}
                        ghostState={activeTab.ghostState}
                        parsedDiff={activeTab.parsedDiff}
                        showDeletedLines={showDeletedLines}
                        notes={activeTabNotes}
                        jumpRequest={jumpRequest}
                        onGhostChar={handleGhostChar}
                        onGhostEnter={handleGhostEnter}
                        onGhostTab={handleGhostTab}
                        onGhostTabLine={handleGhostTabLine}
                        onGhostBackspace={handleGhostBackspace}
                        onToggleBrowse={handleToggleBrowse}
                        onFakeSave={handleFakeSave}
                        onOpenNoteComposer={openNoteComposerForLine}
                        onCursorLineChange={handleCursorLineChange}
                        onSelectionChange={setSelectedRange}
                        onGhostCustomRange={handleGhostCustomRange}
                        onGhostCurrentFunction={handleGhostCurrentFunction}
                      />
                    </div>
                  </>
                ) : (
                  <div className="editor-empty-watermark">
                    <Keyboard size={52} strokeWidth={1.1} color="#343438" />
                    <div className="watermark-title">User VS Agent</div>
                    <div className="watermark-hints">
                      <div>
                        <span>Open File</span>
                        <kbd>Ctrl+P</kbd>
                      </div>
                      <div>
                        <span>Switch Ghost / Browse</span>
                        <kbd>Esc</kbd>
                      </div>
                      <div>
                        <span>Accept Line in Ghost Mode</span>
                        <kbd>Tab</kbd>
                      </div>
                      <div>
                        <span>Fake Save (No Disk Writes)</span>
                        <kbd>Ctrl+S</kbd>
                      </div>
                      <div>
                        <span>Add Review Note</span>
                        <kbd>Ctrl+M</kbd>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>

      {/* ======================== 3. Classic VS Code Status Bar ======================== */}
      <footer className={`statusbar ${fakeSaveToast ? 'fake-saved' : ''}`}>
        <div className="statusbar-left">
          <button
            className="status-item status-branch"
            onClick={() => {
              setActiveSidebar('git');
              setSidebarVisible(true);
            }}
            title="Source Control (Read-Only)"
          >
            <GitBranch size={12} />
            <span>{gitStatus.branch ?? (repo ? 'no-git' : 'no-repo')}</span>
          </button>

          <button
            className="status-item status-readonly"
            onClick={() => setShortcutsVisible(true)}
            title="Physical Read-Only Protection: Target repository is never modified"
          >
            <ShieldCheck size={12} />
            <span>READ-ONLY</span>
          </button>

          {activeTab && (
            <button
              className="status-item"
              onClick={handleToggleBrowse}
              title="Press Esc to toggle Ghost-Typing vs Read-Only Browse"
            >
              {activeTab.mode === 'diff-ghost' ? (
                <>
                  <GitCompare size={12} />
                  <span>DIFF GHOST</span>
                </>
              ) : activeTab.mode === 'ghost' ? (
                <>
                  <Ghost size={12} />
                  <span>GHOST TYPING</span>
                </>
              ) : (
                <>
                  <Eye size={12} />
                  <span>BROWSE</span>
                </>
              )}
            </button>
          )}

          {fakeSaveToast && (
            <span className="status-toast">
              <Check size={12} />
              {fakeSaveToast}
            </span>
          )}
        </div>

        <div className="statusbar-right">
          {activeTab && activeGhostStats && activeTab.mode !== 'browse' && (
            <div className="status-item status-progress" title="Shadow Ghost-Typing Progress">
              <div className="progress-track status-hide-sm">
                <div
                  className="progress-fill"
                  style={{ width: `${activeGhostStats.percent}%` }}
                />
              </div>
              <span>
                {activeGhostStats.segmentCount > 1 && (
                  <span className="status-hide-md">
                    Block {activeGhostStats.segmentIndex + 1}/{activeGhostStats.segmentCount} ·{' '}
                  </span>
                )}
                {activeGhostStats.percent}%
                <span className="status-hide-md">
                  {' '}
                  ({activeGhostStats.completedTargetLines}/{activeGhostStats.totalTargetLines}L)
                </span>
              </span>
              {activeGhostStats.wpm > 0 && (
                <span className="status-hide-md">· {activeGhostStats.wpm} WPM</span>
              )}
            </div>
          )}

          {activeTab && (
            <>
              <span className="status-item">
                Ln {activeTab.activeLine}, Col {activeTab.activeCol}
              </span>
              <span className="status-item status-hide-md">{activeTab.encoding}</span>
              <span className="status-item status-hide-md">{activeTab.eol}</span>
              <span className="status-item status-hide-sm">
                {getDisplayLanguageLabel(activeTab.language)}
              </span>
            </>
          )}

          <button
            className="status-item"
            onClick={() => {
              setActiveSidebar('notes');
              setSidebarVisible(true);
            }}
            title="Open Review Notes Sidebar (Copy for AI)"
          >
            <Copy size={11} />
            <span>Notes: {repoNotes.length}</span>
          </button>
        </div>
      </footer>

      {/* ======================== 4. Overlays & Modals ======================== */}
      {noteComposer && activeTab && (
        <ReviewNotePopover
          relPath={noteComposer.relPath}
          lineNumber={noteComposer.lineNumber}
          functionName={findEnclosingFunctionName(activeTab.cfgResult, noteComposer.lineNumber)}
          codeSnippet={extractCodeSnippet(activeTab.content, noteComposer.lineNumber, 2)}
          existingNotesOnLine={activeTabNotes.filter(
            (n) => n.lineNumber === noteComposer.lineNumber,
          )}
          onSave={handleSaveReviewNote}
          onDelete={handleDeleteReviewNote}
          onClose={() => setNoteComposer(null)}
        />
      )}

      {quickOpenVisible && repo && (
        <QuickOpenModal
          files={allFlatFiles}
          onSelect={(relPath) => openFileTab(relPath)}
          onClose={() => setQuickOpenVisible(false)}
        />
      )}

      {shortcutsVisible && <ShortcutsModal onClose={() => setShortcutsVisible(false)} />}
    </div>
  );
};

export default App;
