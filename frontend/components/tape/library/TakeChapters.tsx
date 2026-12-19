'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ListOrdered, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import { canStartAt, chaptersText, currentChapter, pasteWarning, stamp, type Chapter, type ChapterFormat } from './chapterText';

/**
 * A take's chapters under the player, beside the marked moments: where each
 * topic starts, click to jump there, and one button to copy them as the
 * timestamps a YouTube description or podcast notes need.
 *
 * Patterns borrowed: YouTube's chapter list (time + title, the one playing is
 * marked, click seeks); Descript's "Copy chapters for YouTube" (one click,
 * the format the platform reads); Riverside's editable AI chapters (rename
 * and move a start in place, no dialog). The titles are a draft made from the
 * speaker's own words, and the list says so: people's main complaints about
 * auto-chapters are wrong titles, too many, and no way to fix them. So every
 * chapter can be renamed, moved to the player's time, removed or added, and
 * Cue never overwrites a list someone has edited unless they ask.
 */

interface Data { status: string; chapters: Chapter[]; edited: boolean }
type Reply = { success?: boolean; message?: string } & Partial<Data>;

const SMALL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
const ICON = `grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black disabled:opacity-40 ${FOCUS}`;

function useChapters(takeId: string, transcriptReady: boolean) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const take = (b: Reply) => setData({ status: b.status ?? 'none', chapters: b.chapters ?? [], edited: Boolean(b.edited) });
  const load = useCallback(() => api.get(`/api/recordings/${takeId}/chapters`).then((r) => {
    const b = r as Reply;
    if (b.success) take(b); else setData({ status: 'failed', chapters: [], edited: false });
  }), [takeId]);
  // Again when the transcript arrives: chapters are made from it.
  useEffect(() => { void load(); }, [load, transcriptReady]);

  const save = async (chapters: Chapter[]) => {
    setError('');
    setData((d) => d && { ...d, status: 'ready', chapters: [...chapters].sort((a, b) => a.start - b.start), edited: true });
    const b = (await api.put(`/api/recordings/${takeId}/chapters`, { chapters: chapters.map((c) => ({ id: c.id, start: c.start, title: c.title })) })) as Reply;
    if (b.success) { take(b); return; }
    setError(b.message || 'That change was not saved.');
    void load();
  };
  const remake = async (replace: boolean) => {
    setError('');
    const b = (await api.post(`/api/recordings/${takeId}/chapters/generate`, { replace })) as Reply;
    if (b.success) take(b); else setError(b.message || 'Could not make the chapters.');
  };
  return { data, error, save, remake };
}

function CopyBar({ chapters }: { chapters: Chapter[] }) {
  const [format, setFormat] = useState<ChapterFormat>('youtube');
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(chaptersText(chapters, format)).then(
      () => { setFailed(false); setCopied(true); window.setTimeout(() => setCopied(false), 2000); },
      () => setFailed(true),
    );
  };
  const warning = pasteWarning(chapters, format);
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} className={BTN_PRIMARY_SM}>
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy timestamps'}
        </button>
        <select aria-label="Timestamp format" value={format} onChange={(e) => setFormat(e.target.value as ChapterFormat)} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] ${FOCUS}`}>
          <option value="youtube">For YouTube · 0:00 Title</option>
          <option value="spotify">For Spotify · (00:00) Title</option>
        </select>
        <span role="status" className="sr-only">{copied ? 'Chapters copied' : ''}</span>
      </div>
      {failed && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">Your browser blocked copying. Select the list and copy it by hand.</p>}
      {warning && <p className="mt-2 text-[13px] text-[#6B6F76]">{warning}</p>}
    </div>
  );
}

function EditRow({ chapter, first, now, canMove, autoFocus, onChange, onBlurred, onRemove }: {
  chapter: Chapter; first: boolean; now: number; canMove: boolean; autoFocus: boolean;
  onChange: (c: Chapter) => void; onBlurred: () => void; onRemove: () => void;
}) {
  const [title, setTitle] = useState(chapter.title);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setTitle(chapter.title); }, [chapter.title]);
  useEffect(() => { if (autoFocus) { input.current?.focus(); input.current?.select(); } }, [autoFocus]);
  const commit = () => {
    onBlurred();
    const next = title.replace(/\s+/g, ' ').trim();
    if (!next) { setTitle(chapter.title); return; }
    if (next !== chapter.title) onChange({ ...chapter, title: next });
  };
  return (
    <li className="flex items-center gap-2 py-1">
      <span className="w-[52px] shrink-0 text-[13px] tabular-nums text-[#4A4E55]">{stamp(chapter.start)}</span>
      <input ref={input} value={title} maxLength={100} aria-label={`Name of the chapter at ${stamp(chapter.start)}`}
        onChange={(e) => setTitle(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setTitle(chapter.title); e.currentTarget.blur(); } }}
        className={`${INPUT} min-w-0 flex-1 !rounded-[10px] !px-2.5 !py-1.5 !text-[14px]`} />
      {!first && (
        <button type="button" disabled={!canMove} onClick={() => onChange({ ...chapter, start: now })}
          title={canMove ? `Start this chapter at ${stamp(now)}, where the player is` : 'Move the player to where this chapter should start, at least 10 seconds from the others'}
          className={SMALL}>Start at {stamp(now)}</button>
      )}
      <button type="button" onClick={onRemove} aria-label={`Remove the chapter ${chapter.title}`} title="Remove this chapter" className={ICON}><X size={15} aria-hidden /></button>
    </li>
  );
}

function ReadList({ chapters, now, onSeek }: { chapters: Chapter[]; now: number; onSeek: (sec: number) => void }) {
  const playing = currentChapter(chapters, now);
  return (
    <ol className="mt-2 max-h-[38vh] space-y-0.5 overflow-y-auto pr-1">
      {chapters.map((c) => {
        const on = c.id === playing;
        return (
          <li key={c.id}>
            <button type="button" onClick={() => onSeek(c.start)} aria-current={on ? 'true' : undefined} title={`Play from ${stamp(c.start)}`}
              className={`grid w-full grid-cols-[52px_minmax(0,1fr)] gap-2 rounded-[10px] px-2 py-1.5 text-left text-[14px] ${on ? 'bg-[#F6F7F8]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
              <span className={`tabular-nums ${on ? 'font-semibold text-black' : 'text-[#6B6F76]'}`}>{stamp(c.start)}</span>
              <span className={on ? 'font-medium' : ''}>{c.title}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Remake({ edited, onRemake }: { edited: boolean; onRemake: (replace: boolean) => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); await onRemake(true); setBusy(false); setAsking(false); };
  if (asking) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-[13px] text-[#4A4E55]" role="group" aria-label="Make the chapters again">
        This replaces your changes with a new draft.
        <button type="button" disabled={busy} onClick={() => void go()} className={SMALL}>Replace</button>
        <button type="button" onClick={() => setAsking(false)} className={SMALL}>Keep mine</button>
      </span>
    );
  }
  return (
    <button type="button" disabled={busy} onClick={() => (edited ? setAsking(true) : void go())} className={SMALL} title="Let Cue find the chapters again from the transcript">
      <RotateCcw size={13} aria-hidden /> Make again
    </button>
  );
}

function Editor({ data, now, save, remake, onDone }: {
  data: Data; now: number; save: (c: Chapter[]) => Promise<void>; remake: (replace: boolean) => Promise<void>; onDone: () => void;
}) {
  // Rows are keyed by place, not id: a new chapter gets its real id from the server a moment
  // later, and a row that was rebuilt then would drop what is being typed into it.
  const [focusAt, setFocusAt] = useState(-1);
  const { chapters } = data;
  const change = (c: Chapter) => void save(chapters.map((x) => (x.id === c.id ? c : x)));
  const addable = now > 0 ? canStartAt(chapters, now) : chapters.length === 0;
  const add = () => {
    const start = chapters.length === 0 ? 0 : now;
    setFocusAt(chapters.filter((c) => c.start < start).length);
    void save([...chapters, { id: `new-${Date.now()}`, start, title: 'New chapter', source: 'manual', edited: true }]);
  };
  return (
    <>
      <ol className="mt-2 max-h-[42vh] overflow-y-auto pr-1">
        {chapters.map((c, i) => (
          <EditRow key={i} chapter={c} first={i === 0} now={now} canMove={now > 0 && canStartAt(chapters, now, c.id)} autoFocus={i === focusAt}
            onChange={change} onBlurred={() => setFocusAt(-1)} onRemove={() => void save(chapters.filter((x) => x.id !== c.id))} />
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={!addable} onClick={add} className={SMALL}
          title={addable ? 'Start a new chapter where the player is' : 'Move the player at least 10 seconds from the other chapters'}>
          <Plus size={13} aria-hidden /> Add chapter at {stamp(chapters.length === 0 ? 0 : now)}
        </button>
        <Remake edited={data.edited} onRemake={remake} />
        <button type="button" onClick={onDone} className={`ml-auto ${BTN_SECONDARY} !px-3.5 !py-1 !text-[13px]`}>Done</button>
      </div>
      <p className="mt-2 text-[13px] text-[#6B6F76]">Play or drag the player to the right moment, then use Start at or Add. Changes save as you make them.</p>
    </>
  );
}

const EMPTY: Record<string, string> = {
  'one-topic': 'Cue found no clear change of topic in this take.',
  ready: 'No chapters.',
};

export function TakeChapters({ takeId, now, transcriptStatus, onSeek }: { takeId: string; now: number; transcriptStatus: string; onSeek: (sec: number) => void }) {
  const { data, error, save, remake } = useChapters(takeId, transcriptStatus === 'ready');
  const [editing, setEditing] = useState(false);

  if (!data || data.status === 'failed') return null;
  if (data.status === 'none') {
    const writing = transcriptStatus === 'queued' || transcriptStatus === 'processing';
    return writing ? <p className="mt-5 text-[14px] text-[#6B6F76]">Chapters appear here once the transcript is ready.</p> : null;
  }
  // Too short or silent: nothing to navigate, so no empty box under the player.
  if (data.chapters.length === 0 && !EMPTY[data.status]) return null;

  const has = data.chapters.length > 0;
  return (
    <section aria-label="Chapters" className="mt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-black"><ListOrdered size={14} aria-hidden /> Chapters</h3>
        {!editing && <button type="button" onClick={() => setEditing(true)} className={SMALL}><Pencil size={12} aria-hidden /> {has ? 'Edit' : 'Add chapters'}</button>}
      </div>
      {!has && !editing && <p className="mt-2 text-[14px] text-[#4A4E55]">{EMPTY[data.status]}</p>}
      {has && !editing && !data.edited && <p className="mt-1 text-[13px] text-[#6B6F76]">A first draft from the transcript. Titles use words from the take, so check them before you post.</p>}
      {error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{error}</p>}
      {editing
        ? <Editor data={data} now={now} save={save} remake={remake} onDone={() => setEditing(false)} />
        : has && <><ReadList chapters={data.chapters} now={now} onSeek={onSeek} /><CopyBar chapters={data.chapters} /></>}
    </section>
  );
}
