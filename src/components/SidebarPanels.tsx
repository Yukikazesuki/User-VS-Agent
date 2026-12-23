import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  MessageSquarePlus,
  Network,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  FileTreeNode,
  GitCommitFile,
  GitCommitInfo,
  GitFileChange,
  GitStatusResult,
  RepoMermaidItem,
  ReviewNote,
} from '../../shared/types';
import { formatReviewNotesForAi } from '../utils/repoClient';

/* ============================================================================
 * File Icon Helper
 * ========================================================================== */

export function getFileIconColor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.c') || lower.endsWith('.h')) return '#519aba';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.hpp')) return '#659ad2';
  if (lower.endsWith('.py')) return '#e3c059';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return '#3178c6';
  if (lower.endsWith('.js') || lower.endsWith('.jsx')) return '#f1e05a';
  if (lower.endsWith('.md') || lower.endsWith('.mmd')) return '#4ec9b0';
  if (lower.endsWith('.json')) return '#cbcb41';
  return '#a8b1bc';
}

export const FileTypeIcon: React.FC<{ name: string }> = ({ name }) => {
  const lower = name.toLowerCase();
  const color = getFileIconColor(name);
  if (lower.endsWith('.json')) return <FileJson size={14} color={color} />;
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return <FileText size={14} color={color} />;
  if (lower.endsWith('.mmd')) return <Network size={14} color={color} />;
  return <FileCode2 size={14} color={color} />;
};

/* ============================================================================
 * 1. Explorer Sidebar
 * ========================================================================== */

interface ExplorerViewProps {
  repoName: string;
  tree: FileTreeNode[];
  activeRelPath: string | null;
  gitChangesMap: Map<string, GitFileChange>;
  onOpenFile: (relPath: string) => void;
  onRefresh: () => void;
  onOpenFolder: () => void;
}

function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query.trim()) return nodes;
  const q = query.trim().toLowerCase();
  const res: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.relPath.toLowerCase().includes(q) || node.name.toLowerCase().includes(q)) {
        res.push(node);
      }
    } else if (node.children) {
      const matchedChildren = filterTreeNodes(node.children, query);
      if (matchedChildren.length > 0 || node.name.toLowerCase().includes(q)) {
        res.push({ ...node, children: matchedChildren });
      }
    }
  }
  return res;
}

export const ExplorerView: React.FC<ExplorerViewProps> = ({
  repoName,
  tree,
  activeRelPath,
  gitChangesMap,
  onOpenFile,
  onRefresh,
  onOpenFolder,
}) => {
  const [filterText, setFilterText] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const node of tree) {
      if (node.type === 'directory') initial.add(node.relPath);
    }
    return initial;
  });

  const filteredTree = useMemo(() => filterTreeNodes(tree, filterText), [tree, filterText]);

  const toggleDir = (relPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const renderNodes = (nodes: FileTreeNode[], depth: number) => {
    return nodes.map((node) => {
      const padLeft = 10 + depth * 14;
      if (node.type === 'directory') {
        const isOpen = filterText.trim().length > 0 || expanded.has(node.relPath);
        return (
          <React.Fragment key={node.relPath}>
            <div
              className="tree-row tree-dir"
              style={{ paddingLeft: padLeft }}
              onClick={() => toggleDir(node.relPath)}
            >
              <span className="tree-chevron">
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
              {isOpen ? (
                <FolderOpen size={14} color="#dcb67a" />
              ) : (
                <Folder size={14} color="#c09553" />
              )}
              <span className="tree-label">{node.name}</span>
            </div>
            {isOpen && node.children && renderNodes(node.children, depth + 1)}
          </React.Fragment>
        );
      }

      const gitChange = gitChangesMap.get(node.relPath);
      const isActive = activeRelPath === node.relPath;
      const gitClass = gitChange ? `git-status-${gitChange.statusLabel.toLowerCase()}` : '';

      return (
        <div
          key={node.relPath}
          className={`tree-row tree-file ${isActive ? 'selected' : ''} ${gitClass}`}
          style={{ paddingLeft: padLeft + 16 }}
          onClick={() => onOpenFile(node.relPath)}
          title={node.relPath}
        >
          <FileTypeIcon name={node.name} />
          <span className="tree-label">{node.name}</span>
          {gitChange && <span className={`git-badge ${gitClass}`}>{gitChange.statusLabel}</span>}
        </div>
      );
    });
  };

  return (
    <div className="sidebar-pane">
      <div className="sidebar-header">
        <span className="sidebar-title">EXPLORER</span>
        <div className="sidebar-header-actions">
          <button className="icon-btn" onClick={onRefresh} title="Refresh Repository (Read-Only)">
            <RefreshCw size={13} />
          </button>
          <button className="icon-btn" onClick={onOpenFolder} title="Open Another Folder">
            <FolderOpen size={13} />
          </button>
        </div>
      </div>

      <div className="sidebar-section-bar">
        <ChevronDown size={14} />
        <span className="sidebar-repo-name" title={repoName}>
          {repoName.toUpperCase()}
        </span>
      </div>

      <div className="sidebar-filter-box">
        <Search size={12} className="sidebar-filter-icon" />
        <input
          className="sidebar-filter-input"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filter files..."
        />
      </div>

      <div className="sidebar-scroll-body">
        {filteredTree.length > 0 ? (
          renderNodes(filteredTree, 0)
        ) : (
          <div className="sidebar-empty">No matching files</div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Source Control / Git Diff Sidebar
 * ========================================================================== */

interface GitDiffViewProps {
  gitStatus: GitStatusResult;
  commits: GitCommitInfo[];
  commitFilesCache: Record<string, GitCommitFile[]>;
  activeRelPath: string | null;
  onRefresh: () => void;
  onOpenWorkingDiff: (relPath: string) => void;
  onLoadCommitFiles: (commitHash: string) => void;
  onOpenCommitFileDiff: (commitHash: string, relPath: string) => void;
}

export const GitDiffView: React.FC<GitDiffViewProps> = ({
  gitStatus,
  commits,
  commitFilesCache,
  activeRelPath,
  onRefresh,
  onOpenWorkingDiff,
  onLoadCommitFiles,
  onOpenCommitFileDiff,
}) => {
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);

  const toggleCommit = (hash: string) => {
    if (expandedCommit === hash) {
      setExpandedCommit(null);
    } else {
      setExpandedCommit(hash);
      if (!commitFilesCache[hash]) {
        onLoadCommitFiles(hash);
      }
    }
  };

  return (
    <div className="sidebar-pane">
      <div className="sidebar-header">
        <span className="sidebar-title">SOURCE CONTROL · DIFF GHOST</span>
        <div className="sidebar-header-actions">
          <button className="icon-btn" onClick={onRefresh} title="Refresh Git Status (Read-Only)">
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {!gitStatus.isGitRepo ? (
        <div className="sidebar-empty">
          Current folder is not a Git repository. Open a Git repo to review working diffs & commits.
        </div>
      ) : (
        <div className="sidebar-scroll-body">
          <div className="git-branch-banner">
            <GitBranch size={13} color="#3794ff" />
            <span className="git-branch-name">{gitStatus.branch ?? 'detached'}</span>
            <span className="readonly-chip">READ-ONLY</span>
          </div>

          <div className="sidebar-subhead">
            <span>CHANGES ({gitStatus.changes.length})</span>
            <span className="subhead-hint">Click to Diff-Ghost</span>
          </div>

          {gitStatus.changes.length === 0 ? (
            <div className="sidebar-empty-compact">Working tree clean — review recent commits below</div>
          ) : (
            gitStatus.changes.map((chg) => {
              const baseName = chg.relPath.split('/').pop() ?? chg.relPath;
              const dirName = chg.relPath.includes('/')
                ? chg.relPath.slice(0, chg.relPath.lastIndexOf('/'))
                : '';
              const statusClass = `git-status-${chg.statusLabel.toLowerCase()}`;
              return (
                <div
                  key={chg.relPath}
                  className={`git-change-row ${activeRelPath === chg.relPath ? 'selected' : ''}`}
                  onClick={() => onOpenWorkingDiff(chg.relPath)}
                  title={`Open ${chg.relPath} in Diff Ghost-Typing mode`}
                >
                  <FileTypeIcon name={baseName} />
                  <div className="git-change-names">
                    <span className={`git-change-file ${statusClass}`}>{baseName}</span>
                    {dirName && <span className="git-change-dir">{dirName}</span>}
                  </div>
                  <span className={`git-badge ${statusClass}`}>{chg.statusLabel}</span>
                </div>
              );
            })
          )}

          <div className="sidebar-subhead" style={{ marginTop: 12 }}>
            <span>RECENT COMMITS ({commits.length})</span>
          </div>

          {commits.length === 0 ? (
            <div className="sidebar-empty-compact">No commits found</div>
          ) : (
            commits.map((commit) => {
              const isOpen = expandedCommit === commit.hash;
              const files = commitFilesCache[commit.hash];
              return (
                <div key={commit.hash} className="commit-group">
                  <div className="commit-row" onClick={() => toggleCommit(commit.hash)}>
                    <span className="tree-chevron">
                      {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                    <GitCommitHorizontal size={13} color="#4ec9b0" className="shrink-0" />
                    <div className="commit-meta">
                      <div className="commit-subject" title={commit.subject}>
                        {commit.subject}
                      </div>
                      <div className="commit-sub">
                        <code>{commit.shortHash}</code> · {commit.author} · {commit.relativeDate}
                      </div>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="commit-files">
                      {!files ? (
                        <div className="sidebar-empty-compact">Loading commit files...</div>
                      ) : files.length === 0 ? (
                        <div className="sidebar-empty-compact">No file diffs in commit</div>
                      ) : (
                        files.map((cf) => (
                          <div
                            key={`${commit.hash}:${cf.relPath}`}
                            className="git-change-row commit-file-row"
                            onClick={() => onOpenCommitFileDiff(commit.hash, cf.relPath)}
                            title={`Review ${cf.relPath} at ${commit.shortHash}`}
                          >
                            <FileTypeIcon name={cf.relPath} />
                            <span className="tree-label">{cf.relPath}</span>
                            <span className={`git-badge git-status-${cf.status.toLowerCase()}`}>
                              {cf.status}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. Repository Mermaid Diagrams Sidebar
 * ========================================================================== */

interface RepoMermaidViewProps {
  items: RepoMermaidItem[];
  selectedId: string | null;
  onSelectDiagram: (item: RepoMermaidItem) => void;
  onOpenSourceFile: (relPath: string, lineNumber: number) => void;
  onRefresh: () => void;
}

export const RepoMermaidView: React.FC<RepoMermaidViewProps> = ({
  items,
  selectedId,
  onSelectDiagram,
  onOpenSourceFile,
  onRefresh,
}) => {
  return (
    <div className="sidebar-pane">
      <div className="sidebar-header">
        <span className="sidebar-title">MERMAID DIAGRAMS</span>
        <div className="sidebar-header-actions">
          <button className="icon-btn" onClick={onRefresh} title="Rescan .mmd and .md files">
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="sidebar-scroll-body">
        {items.length === 0 ? (
          <div className="sidebar-empty">
            No <code>.mmd</code> files or Markdown <code>```mermaid</code> blocks found in this
            repository.
            <br />
            <br />
            You can still use <strong>Auto CFG</strong> on any C/C++ or Python file!
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className={`mermaid-list-card ${selectedId === item.id ? 'selected' : ''}`}
              onClick={() => onSelectDiagram(item)}
            >
              <div className="mermaid-card-top">
                <Network size={14} color="#4ec9b0" />
                <span className="mermaid-card-title">{item.title}</span>
                <span className="mermaid-kind-pill">.{item.sourceKind}</span>
              </div>
              <div className="mermaid-card-path">
                <span>
                  {item.relPath}:{item.startLine}
                </span>
                <button
                  className="mini-text-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSourceFile(item.relPath, item.startLine);
                  }}
                >
                  Open
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Review Notes Aggregator Sidebar + One-Click Copy for AI
 * ========================================================================== */

interface ReviewNotesViewProps {
  repoName: string;
  notes: ReviewNote[];
  onJumpToNote: (note: ReviewNote) => void;
  onDeleteNote: (noteId: string) => void;
  onClearAll: () => void;
  onAddNoteAtCurrentLine: () => void;
}

export const ReviewNotesView: React.FC<ReviewNotesViewProps> = ({
  repoName,
  notes,
  onJumpToNote,
  onDeleteNote,
  onClearAll,
  onAddNoteAtCurrentLine,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      // Fallback
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    }
  };

  const handleCopyAll = () => {
    const md = formatReviewNotesForAi(repoName, notes);
    if (md) copyText(md, '__all__');
  };

  return (
    <div className="sidebar-pane">
      <div className="sidebar-header">
        <span className="sidebar-title">REVIEW NOTES ({notes.length})</span>
        <div className="sidebar-header-actions">
          <button
            className="icon-btn"
            onClick={onAddNoteAtCurrentLine}
            title="Add Note at Current Line (Ctrl+M)"
          >
            <MessageSquarePlus size={13} />
          </button>
          {notes.length > 0 && (
            <button className="icon-btn" onClick={onClearAll} title="Clear All In-Memory Notes">
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="notes-action-bar">
        <button
          className="vscode-primary-btn full-width"
          disabled={notes.length === 0}
          onClick={handleCopyAll}
        >
          {copiedId === '__all__' ? <Check size={14} /> : <Copy size={14} />}
          <span>
            {copiedId === '__all__' ? 'Copied Structured Feedback!' : '一键复制全部给 AI'}
          </span>
        </button>
      </div>

      <div className="sidebar-scroll-body">
        {notes.length === 0 ? (
          <div className="sidebar-empty">
            No review notes yet.
            <br />
            <br />
            Press <kbd>Ctrl+M</kbd> or click any line number gutter in the editor to jot down
            in-memory review feedback for your AI agent.
          </div>
        ) : (
          notes.map((note) => (
            <div
              key={note.id}
              className="review-note-card"
              onClick={() => onJumpToNote(note)}
            >
              <div className="note-card-header">
                <span className={`note-tag tag-${note.tag.toLowerCase()}`}>{note.tag}</span>
                <span className="note-location" title={`${note.relPath}:${note.lineNumber}`}>
                  {note.relPath.split('/').pop()}:{note.lineNumber}
                </span>
                <div className="note-card-btns">
                  <button
                    className="icon-btn"
                    title="Copy this note for AI"
                    onClick={(e) => {
                      e.stopPropagation();
                      copyText(formatReviewNotesForAi(repoName, [note]), note.id);
                    }}
                  >
                    {copiedId === note.id ? <Check size={12} color="#4ec9b0" /> : <Copy size={12} />}
                  </button>
                  <button
                    className="icon-btn"
                    title="Delete note"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteNote(note.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              {note.functionName && (
                <div className="note-fn-badge">in {note.functionName}()</div>
              )}
              <div className="note-comment-body">{note.comment}</div>
              <pre className="note-snippet-preview">{note.codeSnippet}</pre>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
