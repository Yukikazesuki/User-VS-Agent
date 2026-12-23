import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { FileTreeNode } from '../../shared/types';
import { FileTypeIcon } from './SidebarPanels';

interface QuickOpenModalProps {
  files: FileTreeNode[];
  onSelect: (relPath: string) => void;
  onClose: () => void;
}

export const QuickOpenModal: React.FC<QuickOpenModalProps> = ({ files, onSelect, onClose }) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files.slice(0, 40);
    const terms = q.split(/\s+/).filter(Boolean);
    return files
      .filter((f) => {
        const lower = f.relPath.toLowerCase();
        return terms.every((t) => lower.includes(t));
      })
      .sort((a, b) => {
        const aName = a.name.toLowerCase().includes(q) ? 0 : 1;
        const bName = b.name.toLowerCase().includes(q) ? 0 : 1;
        return aName - bName || a.relPath.length - b.relPath.length;
      })
      .slice(0, 40);
  }, [files, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (matches.length ? (idx + 1) % matches.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (matches.length ? (idx - 1 + matches.length) % matches.length : 0));
    } else if (e.key === 'Enter' && matches[activeIndex]) {
      e.preventDefault();
      onSelect(matches[activeIndex].relPath);
      onClose();
    }
  };

  return (
    <div className="quick-open-backdrop" onClick={onClose}>
      <div className="quick-open-box" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="quick-open-input-row">
          <Search size={14} color="#858585" />
          <input
            ref={inputRef}
            className="quick-open-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search files by name (Ctrl+P)..."
          />
        </div>
        <div className="quick-open-list">
          {matches.length === 0 ? (
            <div className="quick-open-empty">No matching files</div>
          ) : (
            matches.map((file, idx) => (
              <div
                key={file.relPath}
                className={`quick-open-item ${idx === activeIndex ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onSelect(file.relPath);
                  onClose();
                }}
              >
                <FileTypeIcon name={file.name} />
                <span className="quick-open-name">{file.name}</span>
                <span className="quick-open-path">{file.relPath}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
