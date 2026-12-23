import React from 'react';
import { FolderOpen, GitFork, Keyboard, Play, ShieldCheck, Sparkles } from 'lucide-react';

interface WelcomeViewProps {
  recentFolders: string[];
  onSelectFolder: () => void;
  onOpenRecent: (folderPath: string) => void;
  onOpenDemo: () => void;
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  recentFolders,
  onSelectFolder,
  onOpenRecent,
  onOpenDemo,
}) => {
  return (
    <div className="welcome-view">
      <div className="welcome-inner">
        <div className="welcome-brand">
          <div className="welcome-logo">
            <Keyboard size={34} color="#3794ff" strokeWidth={1.6} />
          </div>
          <div>
            <h1 className="welcome-title">User VS Agent</h1>
            <p className="welcome-subtitle">
              Read-Only Ghost-Typing & Live Flowchart Code Review Companion
            </p>
          </div>
        </div>

        <div className="welcome-columns">
          <div className="welcome-col">
            <h2 className="welcome-section-title">Start</h2>
            <button className="welcome-action-link" onClick={onSelectFolder}>
              <FolderOpen size={16} color="#3794ff" />
              <div>
                <div className="welcome-link-main">Open Local Repository...</div>
                <div className="welcome-link-sub">Ctrl+O · Physical Read-Only (Zero AI conflicts)</div>
              </div>
            </button>

            <button className="welcome-action-link" onClick={onOpenDemo}>
              <Play size={16} color="#4ec9b0" />
              <div>
                <div className="welcome-link-main">Open Built-in Sample Workspace</div>
                <div className="welcome-link-sub">
                  Try C/Python CFG, Repo Mermaid linking, Diff Ghost & Review Notes instantly
                </div>
              </div>
            </button>

            {recentFolders.length > 0 && (
              <>
                <h2 className="welcome-section-title" style={{ marginTop: 24 }}>
                  Recent Folders
                </h2>
                <div className="welcome-recent-list">
                  {recentFolders.map((folder) => {
                    const name = folder.split(/[\\/]/).pop() ?? folder;
                    return (
                      <button
                        key={folder}
                        className="welcome-recent-item"
                        onClick={() => onOpenRecent(folder)}
                        title={folder}
                      >
                        <span className="recent-name">{name}</span>
                        <span className="recent-path">{folder}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="welcome-col">
            <h2 className="welcome-section-title">Built for Waiting on AI Agents</h2>
            <div className="welcome-feature-card">
              <ShieldCheck size={16} color="#4ec9b0" className="shrink-0" />
              <div>
                <strong>100% Physical Read-Only</strong>
                <p>
                  No write IPC, <code>--no-optional-locks</code> on Git, <code>Ctrl+S</code>{' '}
                  triggers simulated UI save only.
                </p>
              </div>
            </div>
            <div className="welcome-feature-card">
              <Sparkles size={16} color="#dcdcaa" className="shrink-0" />
              <div>
                <strong>Shadow Ghost-Typing & Diff Review</strong>
                <p>
                  Blind-type any key to reveal code character-by-character, <code>Tab</code> to
                  accept a line, or review only Git Diff hunks.
                </p>
              </div>
            </div>
            <div className="welcome-feature-card">
              <GitFork size={16} color="#c586c0" className="shrink-0" />
              <div>
                <strong>Bidirectional C/C++ & Python Flowcharts</strong>
                <p>
                  Auto-extracted control flow + repo <code>.mmd/.md</code> diagrams sync live as
                  you type; click nodes to jump directly in Monaco.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
