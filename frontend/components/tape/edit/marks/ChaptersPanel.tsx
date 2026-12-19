'use client';

import { useState } from 'react';
import { Check, Copy, Flag, Plus, Sparkles, Trash2 } from 'lucide-react';
import { chaptersInEdit, youtubeProblems, youtubeText } from '@/lib/edit/chapters';
import { totalLength } from '@/lib/edit/doc';
import { markerHex, placedMarkers } from '@/lib/edit/markers';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { addChapterHere, addMarkerHere, chaptersFromMarkers, deleteChapter, deleteMarker, renameChapter, setChapterStart, setMarker } from './ops';

/**
 * Chapters and markers of the edit, in the order the result plays them.
 *
 * Patterns borrowed: Descript's "Copy chapters for YouTube" (one button, the
 * text YouTube reads, first line 0:00); YouTube Studio's own checks, said
 * here before upload instead of after (at least three chapters, the first at
 * 0:00, each at least 10 seconds: support.google.com/youtube/answer/9884579);
 * Premiere's Markers panel (a list beside the timeline, click to jump,
 * rename in place). Messages are one plain line each; nothing blocks copying,
 * because people paste and fix in YouTube too.
 */

const ROW = 'flex items-center gap-2 px-3 py-2';
const ICON = `grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`;

function Name({ value, label, onSave }: { value: string; label: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setText(value); }
  return (
    <input aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() && text.trim() !== value) onSave(text); else setText(value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(value); e.currentTarget.blur(); } }}
      className={`${INPUT} min-w-0 flex-1 !border-transparent !px-1.5 !py-1 !text-[13px] hover:!border-[#C9CDD2] focus:!border-black`} />
  );
}

/** A chapter's start in this edit, typed ("12:30"). Focus jumps the playhead there; Enter or leaving saves. */
function Start({ value, title, onFocus, onSave }: { value: number; title: string; onFocus: () => void; onSave: (text: string) => Promise<boolean> }) {
  const shown = timecode(value);
  const [text, setText] = useState(shown);
  const [was, setWas] = useState(shown);
  if (was !== shown) { setWas(shown); setText(shown); }
  const commit = async () => { if (text.trim() === shown) return; if (!(await onSave(text))) setText(shown); };
  return (
    <input aria-label={`Start of the chapter ${title}`} value={text} inputMode="numeric" onFocus={onFocus} onChange={(e) => setText(e.target.value)} onBlur={() => void commit()}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(shown); e.currentTarget.blur(); } }}
      className={`${INPUT} w-[64px] shrink-0 !border-transparent !px-1.5 !py-1 !text-[12px] tabular-nums text-[#4A4E55] hover:!border-[#C9CDD2] focus:!border-black`} />
  );
}

/**
 * Where a list comes from: Cue's draft from the transcript and the moments marked with K (the
 * Library's "Make again"), or the edit's markers turned into chapters. A draft over a list someone
 * changed asks first, the way the Library does (Riverside and Descript both keep hand edits).
 */
function Seed({ editor }: { editor: Editor }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const mainId = editor.source.recordingId;
  const draft = async (replace: boolean) => {
    setBusy(true);
    const r = await editor.marks.redraft(mainId, replace);
    setBusy(false);
    setAsking(r === 'edited');
  };
  if (asking) {
    return (
      <div role="group" aria-label="Draft the chapters again" className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#4A4E55]">
        <span className="min-w-0 flex-1">This take&apos;s chapters were changed by hand. A new draft replaces them.</span>
        <button type="button" data-testid="edit-chapters-replace" disabled={busy} onClick={() => void draft(true)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Replace</button>
        <button type="button" onClick={() => setAsking(false)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Keep mine</button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" data-testid="edit-chapters-draft" disabled={busy} onClick={() => void draft(false)} title="Cue finds where topics change in the transcript, starting from the moments marked with K" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>
        <Sparkles size={13} aria-hidden /> Draft from transcript
      </button>
      <button type="button" data-testid="edit-chapters-from-markers" onClick={() => void chaptersFromMarkers(editor)} title="Each marker becomes a chapter named after it" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>
        <Flag size={13} aria-hidden /> Markers to chapters
      </button>
    </div>
  );
}

function CopyChapters({ editor }: { editor: Editor }) {
  const [copied, setCopied] = useState(false);
  const total = totalLength(editor.store.doc);
  const shown = chaptersInEdit(editor.store.doc, editor.marks.lists).shown;
  const problems = youtubeProblems(shown, total);
  const copy = async () => {
    try { await navigator.clipboard.writeText(youtubeText(shown)); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { editor.store.say('Copying was blocked by the browser. Select the list and copy it by hand.'); }
  };
  return (
    <div className="mt-3">
      <button type="button" data-testid="edit-copy-youtube" onClick={() => void copy()} disabled={!shown.length} className={`${BTN_PRIMARY_SM} w-full`}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : 'Copy as YouTube chapters'}
      </button>
      <ul aria-label="YouTube checks" data-testid="edit-youtube-checks" className="mt-2 space-y-1">
        {problems.map((p) => <li key={p.text} className={`text-[12px] leading-snug ${p.level === 'block' ? 'text-[#7A1A0B]' : 'text-[#4A4E55]'}`}>{p.text}</li>)}
        {shown.length > 0 && problems.every((p) => p.level === 'note') && <li className="flex items-center gap-1 text-[12px] text-[#4A4E55]"><Check size={12} aria-hidden /> Ready for a YouTube description.</li>}
      </ul>
    </div>
  );
}

export function ChaptersPanel({ editor }: { editor: Editor }) {
  const { store, marks, player, selection } = editor;
  const { shown, hidden } = chaptersInEdit(store.doc, marks.lists);
  const markers = placedMarkers(store.doc, marks.studio);
  return (
    <div className="p-3 text-black">
      <section aria-labelledby="ch-h">
        <div className="flex items-center justify-between">
          <h3 id="ch-h" className="text-[13px] font-semibold">Chapters</h3>
          <button type="button" data-testid="edit-add-chapter" onClick={() => void addChapterHere(editor)} title={`Start a chapter at the playhead (${editor.keys.hint('chapter.add') || 'no key'})`} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><Plus size={14} aria-hidden /> At playhead</button>
        </div>
        <p className="mt-1 text-[12px] text-[#6B6F76]">Saved with the take, so the Library and every edit of it show the same list. Times are where each starts in this edit.</p>
        {shown.length ? (
          <ol className={`${LIST_CARD} mt-2`} data-testid="edit-chapter-list">
            {shown.map((c) => (
              <li key={c.key} className={`${ROW} ${selection?.kind === 'chapter' && selection.key === c.key ? 'bg-[#F4FBD3]' : ''}`}>
                <Start value={c.edited} title={c.title} onFocus={() => { player.seek(c.edited); editor.select({ kind: 'chapter', key: c.key }); }} onSave={(t) => setChapterStart(editor, c.key, t)} />
                <Name value={c.title} label={`Name of the chapter at ${timecode(c.edited)}`} onSave={(v) => void renameChapter(editor, c.key, v)} />
                <button type="button" onClick={() => void deleteChapter(editor, c.key)} aria-label={`Delete chapter ${c.title}`} className={ICON}><Trash2 size={14} aria-hidden /></button>
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 rounded-[14px] bg-[#F6F7F8] p-3 text-[13px] text-[#4A4E55]">No chapters yet. Move the playhead to where a topic starts and add one.</p>}
        {hidden > 0 && <p className="mt-1.5 text-[12px] text-[#6B6F76]">{hidden === 1 ? '1 chapter is' : `${hidden} chapters are`} in parts this edit cuts, so not listed.</p>}
        <Seed editor={editor} />
        <CopyChapters editor={editor} />
      </section>
      <section aria-labelledby="mk-h" className="mt-5">
        <div className="flex items-center justify-between">
          <h3 id="mk-h" className="text-[13px] font-semibold">Markers</h3>
          <button type="button" data-testid="edit-add-marker" onClick={() => addMarkerHere(editor)} title={`Add a marker at the playhead (${editor.keys.hint('marker.add') || 'no key'})`} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><Flag size={14} aria-hidden /> At playhead</button>
        </div>
        <p className="mt-1 text-[12px] text-[#6B6F76]">Notes for you while editing; they are not exported. Moments marked in the studio start here.</p>
        {markers.length > 0 && (
          <ol className={`${LIST_CARD} mt-2`} data-testid="edit-marker-list">
            {markers.map((m) => (
              <li key={m.id} className={ROW}>
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px] border border-black" style={{ background: markerHex(m.color) }} />
                <button type="button" onClick={() => { player.seek(m.edited); editor.select({ kind: 'marker', id: m.id }); }} className={`w-[44px] shrink-0 text-left text-[12px] tabular-nums text-[#4A4E55] hover:text-black ${FOCUS}`}>{timecode(m.edited)}</button>
                <Name value={m.label} label={`Name of the marker at ${timecode(m.edited)}`} onSave={(v) => setMarker(editor, m.id, { label: v })} />
                <button type="button" onClick={() => deleteMarker(editor, m.id)} aria-label={`Delete marker ${m.label}`} className={ICON}><Trash2 size={14} aria-hidden /></button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
