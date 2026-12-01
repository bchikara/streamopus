'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Trash2 } from 'lucide-react';
import { dueLabel, momentHref } from '@/lib/meeting/notes';
import { kindLabel, memoryTextProblem, originLine, type MemoryItem } from '@/lib/meeting/memory';
import { FOCUS, ICON_BTN_SM } from '../../ui';
import { AutoText } from './NotesItems';

/**
 * One remembered thing (ChatGPT's "Manage memories" row: a plain sentence you
 * can correct in place or forget with one press; Granola/Notion's text-is-the-
 * editor, saved when you leave the field). An action item keeps Otter and
 * Linear's checkbox; ticking it ticks the meeting's notes too. The grey line
 * says where it came from and opens that moment of the transcript.
 */

interface Props {
  item: MemoryItem;
  onEdit: (id: string, change: { text?: string; done?: boolean }) => Promise<boolean>;
  onForget: (id: string) => void;
}

function Tick({ item, onEdit }: Pick<Props, 'item' | 'onEdit'>) {
  const done = Boolean(item.done);
  return (
    <button type="button" role="checkbox" aria-checked={done} aria-label={done ? 'Mark as not done' : 'Mark as done'} onClick={() => void onEdit(item.id, { done: !done })}
      className={`mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border-[1.5px] border-black ${done ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`} data-testid="memory-tick">
      {done && <Check size={13} strokeWidth={3} aria-hidden />}
    </button>
  );
}

export function MemoryRow({ item, onEdit, onForget }: Props) {
  const [draft, setDraft] = useState(item.text);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setDraft(item.text); }, [item.text]);
  const leave = () => {
    if (draft === item.text) return;
    const p = memoryTextProblem(draft);
    if (p) { setProblem(p); return; }
    setProblem(null);
    void onEdit(item.id, { text: draft.trim() });
  };
  const origin = originLine(item);
  return (
    <li className="group flex items-start gap-3 px-4 py-3" data-testid="memory-row" data-kind={item.kind}>
      {item.kind === 'commitment' ? <Tick item={item} onEdit={onEdit} /> : <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-black" />}
      <div className="min-w-0 flex-1">
        <div onBlur={leave}>
          <AutoText value={draft} onChange={setDraft} label={`${kindLabel(item.kind)}: edit`} className={`text-[15px] leading-relaxed ${item.done ? 'text-[#6B6F76] line-through' : ''}`} testId="memory-text" />
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-[#6B6F76]">
          <span className="font-medium text-[#4A4E55]">{kindLabel(item.kind)}</span>
          {item.owner && <span>{item.owner}</span>}
          {item.due && <span>Due {dueLabel(item.due)}</span>}
          {item.meetingId
            ? <Link href={momentHref(item.meetingId, item.startMs, item.lineId)} className={`rounded hover:text-black hover:underline ${FOCUS}`}>{origin}</Link>
            : <span>{origin}</span>}
        </p>
        {problem && <p role="status" className="mt-1 text-[13px] text-[#4A4E55]">{problem}</p>}
      </div>
      <button type="button" onClick={() => onForget(item.id)} aria-label={`Forget: ${item.text.slice(0, 60)}`} className={`${ICON_BTN_SM} opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100`} data-testid="memory-forget">
        <Trash2 size={14} aria-hidden />
      </button>
    </li>
  );
}
