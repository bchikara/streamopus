'use client';

import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Clock, Lock, X } from 'lucide-react';
import { timecode } from '@/lib/edit/timeline';
import { suggest, typingMention, type Mentionable } from '@/lib/review/mentions';
import type { Moment } from '@/lib/review/types';
import { draw, type Shape } from '@/lib/review/annotations';
import { DrawTools } from './DrawTools';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT, MENU, MENU_ITEM } from '../ui';

/**
 * Writing a review comment. Frame.io's pattern: the comment takes the
 * playhead's time by itself the moment you start typing (the chip shows it,
 * click it to take the playhead again), and "Add end" turns it into a range
 * (in–out) ending at the playhead. Figma's @mention picker: typing "@" offers
 * the people who have access; Enter or a click puts the name in. Replies have
 * no time. Cmd/Ctrl+Enter sends. On the owner's own pages a "Team only"
 * switch (Frame.io's internal comments) keeps the note off every review link.
 */

interface Props {
  people: ReadonlyArray<Mentionable>;
  /** The player's time now (seconds on its clock); absent for a reply. */
  now?: () => number;
  /** Asks for a name first (a reviewer without an account). */
  askName?: { value: string; onChange: (v: string) => void };
  placeholder: string;
  onSend: (body: string, moment: Moment | null, opts: { internal: boolean; shapes?: Shape[] }) => Promise<boolean>;
  /** Offer drawing on the frame (collab-frame-annotations): a layer over the player must be mounted. */
  drawable?: boolean;
  /** Offer the "Team only" switch (the owner's pages; never a review link). */
  allowInternal?: boolean;
  onCancel?: () => void;
  autoFocus?: boolean;
  testId?: string;
}

function MentionMenu({ items, active, onPick }: { items: Mentionable[]; active: number; onPick: (p: Mentionable) => void }) {
  if (!items.length) return null;
  return (
    <ul role="listbox" aria-label="People to mention" className={`absolute bottom-full left-0 z-20 mb-1 w-[220px] ${MENU}`}>
      {items.map((p, i) => (
        <li key={p.id} role="option" aria-selected={i === active}>
          <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(p); }} className={`${MENU_ITEM} ${i === active ? 'bg-[#F6F7F8]' : ''}`}>@{p.name}</button>
        </li>
      ))}
    </ul>
  );
}

function TimeChip({ moment, onRetake, onEnd, onClearEnd }: { moment: Moment; onRetake: () => void; onEnd: () => void; onClearEnd: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
      <button type="button" data-testid="comment-time" onClick={onRetake} title="Take the playhead's time" className={`inline-flex items-center gap-1 rounded-full bg-[#C7F000] px-2 py-0.5 font-semibold tabular-nums text-black ring-1 ring-black ${FOCUS}`}>
        <Clock size={11} aria-hidden /> {timecode(moment.at)}{moment.end !== undefined ? ` – ${timecode(moment.end)}` : ''}
      </button>
      {moment.end === undefined
        ? <button type="button" data-testid="comment-add-end" onClick={onEnd} className={`rounded-full px-2 py-0.5 text-[#4A4E55] ring-1 ring-[#E3E5E8] hover:ring-black ${FOCUS}`}>Add end at playhead</button>
        : <button type="button" onClick={onClearEnd} aria-label="Remove the end of the range" className={`grid h-5 w-5 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F1F2F4] ${FOCUS}`}><X size={12} aria-hidden /></button>}
    </div>
  );
}

/** The @ picker: offers people while "@name" is typed before the caret; arrows, Enter or Tab, Escape. */
function useMentionMenu(people: ReadonlyArray<Mentionable>, box: RefObject<HTMLTextAreaElement | null>, body: string, setBody: (v: string) => void) {
  const [menu, setMenu] = useState<{ start: number; items: Mentionable[]; active: number } | null>(null);
  const update = (text: string, caret: number) => {
    const typing = typingMention(text, caret);
    const items = typing ? suggest(people, typing.query) : [];
    setMenu(typing && items.length ? { start: typing.start, items, active: 0 } : null);
  };
  const pick = (p: Mentionable) => {
    const el = box.current;
    if (!el || !menu) return;
    const caret = el.selectionStart ?? body.length;
    setBody(`${body.slice(0, menu.start)}@${p.name} ${body.slice(caret)}`);
    setMenu(null);
    requestAnimationFrame(() => { const at = menu.start + p.name.length + 2; el.focus(); el.setSelectionRange(at, at); });
  };
  /** True when the key was the menu's. */
  const menuKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!menu) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenu({ ...menu, active: (menu.active + (e.key === 'ArrowDown' ? 1 : menu.items.length - 1)) % menu.items.length }); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(menu.items[menu.active]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); setMenu(null); return true; }
    return false;
  };
  return { menu, setMenu, update, pick, menuKey };
}

export function CommentComposer({ people, now, askName, placeholder, onSend, onCancel, autoFocus, testId = 'comment-box', allowInternal, drawable }: Props) {
  const [internal, setInternal] = useState(false);
  const [body, setBody] = useState('');
  const [moment, setMoment] = useState<Moment | null>(null);
  const [sending, setSending] = useState(false);
  const [hint, setHint] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const { menu, setMenu, update, pick, menuKey } = useMentionMenu(people, box, body, setBody);

  const takeTime = () => { if (now) setMoment({ at: Math.max(0, now()) }); };
  const addEnd = () => {
    if (!now || !moment) return;
    const t = now();
    if (t > moment.at + 0.05) { setMoment({ at: moment.at, end: t }); setHint(''); } else setHint('Move the playhead past the start, then add the end.');
  };
  const onText = (text: string, caret: number) => {
    setBody(text);
    if (now && !moment && text.trim()) takeTime();
    update(text, caret);
  };
  const send = async () => {
    const text = body.trim();
    if (!text || sending) return;
    if (askName && !askName.value.trim()) { setHint('Add your name first, so the owner knows who wrote this.'); return; }
    setSending(true);
    const shapes = drawable ? draw.get().shapes : [];
    const ok = await onSend(text, now ? moment ?? { at: Math.max(0, now()) } : null, { internal: allowInternal === true && internal, ...(shapes.length ? { shapes } : {}) });
    if (ok && drawable) draw.reset();
    setSending(false);
    if (ok) { setBody(''); setMoment(null); setHint(''); }
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (menuKey(e)) return;
    if (e.key === 'Escape' && onCancel) { onCancel(); return; }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      {askName && <input value={askName.value} onChange={(e) => askName.onChange(e.target.value)} onKeyDown={(e) => e.stopPropagation()} maxLength={60} placeholder="Your name" aria-label="Your name" data-testid="reviewer-name" className={INPUT} />}
      <div className="relative">
        <textarea ref={box} value={body} rows={2} maxLength={2000} autoFocus={autoFocus} placeholder={placeholder} aria-label={placeholder}
          onChange={(e) => onText(e.target.value, e.target.selectionStart ?? e.target.value.length)} onKeyDown={keys} onBlur={() => setMenu(null)}
          className={`${INPUT} min-h-[64px] resize-y text-[14px]`} />
        {menu && <MentionMenu items={menu.items} active={menu.active} onPick={pick} />}
      </div>
      {now && moment && <TimeChip moment={moment} onRetake={takeTime} onEnd={addEnd} onClearEnd={() => setMoment({ at: moment.at })} />}
      {hint && <p role="status" className="text-[12px] text-[#4A4E55]">{hint}</p>}
      {drawable && now && <DrawTools onStart={() => { if (!moment) takeTime(); }} />}
      <div className="flex items-center justify-end gap-2">
        {allowInternal && (
          <button type="button" role="switch" aria-checked={internal} data-testid={`${testId}-internal`} onClick={() => setInternal((v) => !v)}
            title="Team only: never shown on review links" className={`mr-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium ring-1 ${internal ? 'bg-black text-white ring-black' : 'text-[#4A4E55] ring-[#E3E5E8] hover:ring-black'} ${FOCUS}`}>
            <Lock size={11} aria-hidden /> Team only
          </button>
        )}
        {onCancel && <button type="button" onClick={onCancel} className={BTN_SECONDARY}>Cancel</button>}
        <button type="button" data-testid={`${testId}-send`} onClick={() => void send()} disabled={!body.trim() || sending} className={BTN_PRIMARY_SM}>{sending ? 'Sending…' : now ? 'Comment' : 'Reply'}</button>
      </div>
    </div>
  );
}
