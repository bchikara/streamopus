'use client';

import { useEffect, useRef } from 'react';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { mediaUrl, type MediaRef } from '@/lib/edit/api';
import { timecode } from '@/lib/edit/timeline';
import { framesOf, type TrimFrame, type TrimTarget } from '@/lib/edit/trimSession';
import { BTN_PRIMARY_SM, BTN_SECONDARY, KBD, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { cancelTrim, commitTrim, switchTrim, useLiveTrim } from './session';
import { movedText } from './TrimHint';

/**
 * The precision trimmer's two-up, over the preview while a trim is on: the outgoing frame on the left and the
 * incoming frame on the right, each with its timecode in its own footage and in the edit (Final Cut's two-up display
 * while trimming, Premiere's Trim Monitor, iMovie's precision editor). The complaint it answers: trimming blind, one
 * frame at a time, and checking the result by playing it back. A slip shows the clip's new first and last frames, a
 * slide the frames either side of the clip. Frames are drawn by their own paused video elements, so playback is left
 * alone. Not a dialog: the keys keep working (arrows a frame, Shift ten, Enter keep, Esc cancel) and a click on the
 * timeline keeps the trim. The picture area stays dark like the video tiles; the bar under it is the light theme.
 */

const pad = (n: number) => String(n).padStart(2, '0');
/** "0:12:07": minutes, seconds and frames at 30 fps (how editors read an edit point). */
const smpte = (sec: number) => { const f = Math.round(Math.max(0, sec) * 30); return `${timecode(Math.floor(f / 30))}:${pad(f % 30)}`; };

/** The picture a frame comes from: the first visible person's camera or screen, or the added picture. */
function refAt(editor: Editor, source: number): { ref: MediaRef | null; offset: number; name: string } {
  const here = editor.sources.at(source);
  const s = here.source;
  if (!s) return { ref: null, offset: here.offset, name: editor.sources.name(here.id) };
  if (s.still) return { ref: s.still, offset: here.offset, name: s.title };
  const shown = s.people.find((p) => (p.video || p.screen) && !editor.store.doc.people[p.id]?.hidden) ?? s.people.find((p) => p.video || p.screen);
  return { ref: shown?.video ?? shown?.screen ?? null, offset: here.offset, name: shown?.name ?? s.title };
}

function Frame({ editor, frame, side }: { editor: Editor; frame: TrimFrame | null; side: 'a' | 'b' }) {
  const video = useRef<HTMLVideoElement>(null);
  const at = frame ? refAt(editor, frame.source) : null;
  const url = at?.ref ? mediaUrl(at.ref) : '';
  const still = Boolean(at?.ref && editor.sources.at(frame?.source ?? 0).source?.still);
  const local = frame && at ? Math.max(0, frame.source - at.offset) : 0;
  useEffect(() => {
    const el = video.current;
    if (!el || !url) return;
    const go = () => { if (Math.abs(el.currentTime - local) > 0.001) el.currentTime = local; };
    if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true });
    return () => el.removeEventListener('loadedmetadata', go);
  }, [url, local]);
  return (
    <figure data-testid={`trim-frame-${side}`} className="relative flex min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[8px] bg-[#2B2E33]">
        {frame && url && !still && <video ref={video} src={url} crossOrigin="use-credentials" muted playsInline preload="auto" className="absolute inset-0 h-full w-full object-contain" />}
        {/* eslint-disable-next-line @next/next/no-img-element -- a still frame from the API; next/image would need remote-domain config */}
        {frame && url && still && <img src={url} crossOrigin="use-credentials" alt="" className="absolute inset-0 h-full w-full object-contain" />}
        {!frame && <p className="absolute inset-0 grid place-items-center text-[12px] text-white/60">{side === 'a' ? 'Start of the edit' : 'End of the edit'}</p>}
      </div>
      <figcaption className="mt-1.5 flex items-baseline justify-between gap-2 text-[11px] text-white/80">
        <span className="font-semibold text-white">{frame?.label ?? ''}</span>
        {frame && <span className="tabular-nums" data-testid={`trim-tc-${side}`} title={`In ${at?.name ?? 'the footage'} / in the edit`}>{smpte(frame.source % SOURCE_STRIDE)} <span className="text-white/50">/ {smpte(frame.edited)}</span></span>}
      </figcaption>
    </figure>
  );
}

type Mode = { label: string; target: TrimTarget };

/** Roll, or a ripple trim of either side, at the cut before clip `index` (Premiere's Trim Monitor offers the same three). */
function cutModes(index: number, ids: string[]): Mode[] {
  return [
    { label: 'Roll', target: { kind: 'roll', index } },
    { label: 'Trim out', target: { kind: 'ripple', id: ids[index - 1], side: 'end' } },
    { label: 'Trim in', target: { kind: 'ripple', id: ids[index], side: 'start' } },
  ];
}

/** The kinds the trimmer can switch between for what it is on. */
function modesOf(target: TrimTarget, ids: string[]): Mode[] {
  if (target.kind === 'roll') return cutModes(target.index, ids);
  const i = ids.indexOf(target.id);
  if (target.kind === 'ripple') {
    const cut = target.side === 'start' ? i : i + 1;
    return cut >= 1 && cut < ids.length ? cutModes(cut, ids) : [{ label: 'Trim', target }];
  }
  const slide: Mode[] = i > 0 && i < ids.length - 1 ? [{ label: 'Slide', target: { kind: 'slide', id: target.id } }] : [];
  return [{ label: 'Slip', target: { kind: 'slip', id: target.id } }, ...slide];
}

const same = (a: TrimTarget, b: TrimTarget) => JSON.stringify(a) === JSON.stringify(b);

export function TwoUp({ editor }: { editor: Editor }) {
  const live = useLiveTrim();
  if (!live || (live.via !== 'keys' && Math.abs(live.session.delta) < 0.0005)) return null;
  const { session } = live;
  const frames = framesOf(session, editor.source.duration);
  const modes = live.via === 'keys' ? modesOf(session.target, session.base.clips.map((c) => c.id)) : [];
  return (
    <div data-testid="trim-two-up" data-mode={session.target.kind} role="group" aria-label="Precision trim: outgoing and incoming frames"
      className="absolute inset-0 z-[30] flex flex-col bg-[#121316]">
      <div className="flex min-h-0 flex-1 gap-2 p-2">
        <Frame editor={editor} frame={frames.a} side="a" />
        <div aria-hidden className="w-[3px] self-stretch rounded-full bg-[#C7F000]" />
        <Frame editor={editor} frame={frames.b} side="b" />
      </div>
      {live.via === 'keys' && (
        <div className="flex flex-wrap items-center gap-2 border-t-[1.5px] border-black bg-white px-2 py-1.5">
          {modes.length > 1 && (
            <div role="radiogroup" aria-label="Trim kind" className={`${SEGMENTED} !p-0.5`}>
              {modes.map((m) => <button key={m.label} type="button" role="radio" aria-checked={same(m.target, session.target)} onClick={() => switchTrim(editor, m.target)} className={`${SEGMENT} !px-2.5 !py-0.5 !text-[12px]`}>{m.label}</button>)}
            </div>
          )}
          <span className="text-[12px] font-medium tabular-nums text-black" data-testid="trim-moved">{movedText(session.delta)}</span>
          <span className="hidden text-[11px] text-[#4A4E55] lg:inline"><kbd className={KBD}>←</kbd> <kbd className={KBD}>→</kbd> a frame, Shift for ten</span>
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" onClick={() => cancelTrim(editor)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`}>Cancel</button>
            <button type="button" data-testid="trim-keep" onClick={() => commitTrim(editor)} className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[12px]`}>Keep</button>
          </div>
        </div>
      )}
    </div>
  );
}
