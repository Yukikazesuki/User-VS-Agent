import React, { useEffect, useRef, useState } from 'react';
import { MessageSquareCode, Trash2, X } from 'lucide-react';
import type { ReviewNote, ReviewTag } from '../../shared/types';

const TAGS: ReviewTag[] = ['Bug', 'Logic', 'Perf', 'Refactor', 'Question', 'Note'];

interface ReviewNotePopoverProps {
  relPath: string;
  lineNumber: number;
  functionName?: string;
  codeSnippet: string;
  existingNotesOnLine: ReviewNote[];
  onSave: (tag: ReviewTag, comment: string, editingNoteId?: string) => void;
  onDelete: (noteId: string) => void;
  onClose: () => void;
}

export const ReviewNotePopover: React.FC<ReviewNotePopoverProps> = ({
  relPath,
  lineNumber,
  functionName,
  codeSnippet,
  existingNotesOnLine,
  onSave,
  onDelete,
  onClose,
}) => {
  const initialNote = existingNotesOnLine[0];
  const [editingId, setEditingId] = useState<string | undefined>(initialNote?.id);
  const [tag, setTag] = useState<ReviewTag>(initialNote?.tag ?? 'Logic');
  const [comment, setComment] = useState<string>(initialNote?.comment ?? '');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [lineNumber, editingId]);

  const handleSubmit = () => {
    const trimmed = comment.trim();
    if (!trimmed) return;
    onSave(tag, trimmed, editingId);
    onClose();
  };

  return (
    <div className="note-popover-backdrop" onClick={onClose}>
      <div className="note-popover" onClick={(e) => e.stopPropagation()}>
        <div className="note-popover-header">
          <div className="note-popover-title">
            <MessageSquareCode size={15} color="#3794ff" />
            <span>Review Note · </span>
            <code>
              {relPath}:{lineNumber}
            </code>
            {functionName && <span className="note-popover-fn">in {functionName}()</span>}
          </div>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            <X size={14} />
          </button>
        </div>

        <pre className="note-popover-snippet">{codeSnippet}</pre>

        <div className="note-tag-row">
          {TAGS.map((t) => (
            <button
              key={t}
              className={`note-tag-choice ${tag === t ? 'selected' : ''} tag-${t.toLowerCase()}`}
              onClick={() => setTag(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <textarea
          ref={textareaRef}
          className="note-textarea"
          rows={4}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Write review feedback for your AI agent... (Ctrl+Enter to save, Esc to cancel)"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onClose();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleSubmit();
            }
          }}
        />

        <div className="note-popover-footer">
          <div className="note-popover-hint">
            Stored strictly in memory · Zero writes to target repo
          </div>
          <div className="note-popover-actions">
            {editingId && (
              <button
                className="vscode-danger-btn"
                onClick={() => {
                  onDelete(editingId);
                  setEditingId(undefined);
                  setComment('');
                  onClose();
                }}
              >
                <Trash2 size={13} />
                Delete
              </button>
            )}
            <button className="vscode-secondary-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              className="vscode-primary-btn"
              disabled={!comment.trim()}
              onClick={handleSubmit}
            >
              {editingId ? 'Update Note' : 'Save Note (Ctrl+Enter)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
