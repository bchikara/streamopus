'use client';

import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';

/**
 * Click-to-rename (Notion / Linear titles): the name is text until you click
 * the pencil or double-click; Enter saves, Esc cancels, blur saves. Shows the
 * new name immediately and reverts if saving fails.
 */
export function Editable({ value, label, onSave, className = '', showPencil = false }: { value: string; label: string; onSave: (next: string) => Promise<boolean>; className?: string; /** Keep the pencil visible (where renaming is expected, e.g. an editor title). */ showPencil?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setShown(value); setDraft(value); }, [value]);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);

  const commit = async () => {
    const next = draft.trim();
    setEditing(false);
    if (!next || next === shown) { setDraft(shown); return; }
    const before = shown;
    setShown(next);
    if (!(await onSave(next))) { setShown(before); setDraft(before); }
  };

  if (editing) {
    return (
      <input
        ref={input}
        value={draft}
        aria-label={label}
        maxLength={120}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void commit(); }
          if (e.key === 'Escape') { e.preventDefault(); setDraft(shown); setEditing(false); }
          e.stopPropagation();
        }}
        onClick={(e) => e.preventDefault()}
        className={`w-full min-w-0 rounded-md bg-white px-1.5 outline-none ring-2 ring-black ${className}`}
      />
    );
  }
  return (
    <span className="group/edit inline-flex min-w-0 max-w-full items-center gap-1.5">
      <span className={`truncate ${className}`} onDoubleClick={(e) => { e.preventDefault(); setEditing(true); }}>{shown}</span>
      <button
        type="button"
        aria-label={`Rename ${shown}`}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setEditing(true); }}
        className={`grid h-6 w-6 shrink-0 place-items-center rounded-md text-[#6B6F76] ${showPencil ? 'opacity-100' : 'opacity-0'} transition-opacity hover:bg-[#EEF0F2] hover:text-black focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black group-hover/edit:opacity-100`}
      >
        <Pencil size={13} />
      </button>
    </span>
  );
}
