'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ArrowDown, ChevronDown, ChevronUp, Highlighter, Search, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { clock } from '@/lib/meeting/files';
import { markPieces, matchIds, matchLabel, stateLine, stepMatch, type LiveLine } from '@/lib/studio/liveTranscriptView';
import { BTN_SECONDARY, FOCUS, ICON_BTN_SM, INPUT } from '@/components/tape/ui';
import { useLiveTranscript } from './useLiveTranscript';

/**
 * The live transcript in the studio, for the host and producers
 * (tracker ai-live-transcript-tools). Research:
 * - Zoom and Teams live transcript: search lights every match in place and
 *   steps through them ("2 of 5", up and down); it never hides lines, because
 *   the words around a match are the context you came for.
 * - Otter live: a line is highlighted with one click on the line itself;
 *   highlighted lines stand out in the list and are collected after the call.
 * - Riverside Magic Clips / "Mark clip": a mark during the take becomes a
 *   marker in the editor and a hint for clips. Here a highlighted line is a
 *   mark on the take at the line's end, so the editor and the Clipper use it.
 * Follows the meeting transcript (TranscriptPanel): new lines arrive at the
 * bottom and the list follows unless you scrolled up; "Jump to latest".
 * Guests never see this panel.
 */

interface Props { isOpen: boolean; onClose: () => void; socket: Socket | null; sessionId: string; recording: boolean }

function useFollow(count: number) {
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  useEffect(() => { if (following && box.current) box.current.scrollTop = box.current.scrollHeight; }, [count, following]);
  const onScroll = () => { const el = box.current; if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 40); };
  return { box, following, setFollowing, onScroll };
}

function Switch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} aria-label="Live transcript"
      className={`relative h-6 w-11 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${on ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
      <span aria-hidden className={`absolute top-[2px] h-4 w-4 rounded-full bg-black transition-[left] ${on ? 'left-[22px]' : 'left-[2px]'}`} />
    </button>
  );
}

function Line({ line, query, current, marked, onMark }: { line: LiveLine; query: string; current: boolean; marked: boolean; onMark: () => void }) {
  return (
    <li id={`live-line-${line.id}`} data-testid="live-line" data-marked={marked ? '1' : undefined}
      className={`group relative rounded-[12px] border-l-4 py-1.5 pl-2.5 pr-10 ${marked ? 'border-[#C7F000] bg-[#F7FCE0]' : 'border-transparent'} ${current ? 'ring-2 ring-black' : ''}`}>
      <p className="flex items-baseline gap-2 text-[13px]"><span className="font-semibold text-black">{line.name}</span><span className="tabular-nums text-[#6B6F76]">{clock(line.startMs)}</span>{marked && <span className="text-[12px] font-medium text-[#4A4E55]">Highlighted for clips</span>}</p>
      <p className="mt-0.5 text-[15px] leading-relaxed text-black">
        {markPieces(line.text, query).map((p, i) => (p.hit ? <mark key={i} className="rounded-[3px] bg-[#C7F000] px-0.5 text-black">{p.text}</mark> : <span key={i}>{p.text}</span>))}
      </p>
      <button type="button" onClick={onMark} aria-pressed={marked} aria-label={marked ? `Remove highlight: ${line.text.slice(0, 60)}` : `Highlight for clips: ${line.text.slice(0, 60)}`}
        title={marked ? 'Remove highlight' : 'Highlight for clips (a mark on the take)'}
        className={`absolute right-1 top-1.5 ${ICON_BTN_SM} ${marked ? 'bg-black text-[#C7F000]' : 'text-black opacity-60 hover:bg-[#F6F7F8] hover:opacity-100 group-hover:opacity-100'} ${FOCUS}`}>
        <Highlighter size={15} aria-hidden />
      </button>
    </li>
  );
}

function SearchBar({ query, setQuery, label, step, disabled }: { query: string; setQuery: (q: string) => void; label: string; step: (d: 1 | -1) => void; disabled: boolean }) {
  return (
    <div className="flex items-center gap-1.5 border-b border-[#E3E5E8] px-4 py-2.5">
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">Search the live transcript</span>
        <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6F76]" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search what was said"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }}
          className={`${INPUT} py-1.5 pl-8 text-[14px]`} data-testid="live-search" />
      </label>
      <span role="status" className="shrink-0 text-right text-[12px] tabular-nums text-[#4A4E55]" data-testid="live-match-count">{label}</span>
      <button type="button" onClick={() => step(-1)} disabled={disabled} aria-label="Previous match" className={`${ICON_BTN_SM} disabled:opacity-40 ${FOCUS}`}><ChevronUp size={16} aria-hidden /></button>
      <button type="button" onClick={() => step(1)} disabled={disabled} aria-label="Next match" className={`${ICON_BTN_SM} disabled:opacity-40 ${FOCUS}`}><ChevronDown size={16} aria-hidden /></button>
    </div>
  );
}

export function LiveTranscriptPanel({ isOpen, onClose, socket, sessionId, recording }: Props) {
  const live = useLiveTranscript(socket, sessionId, recording);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(-1);
  const matches = useMemo(() => matchIds(live.lines, query), [live.lines, query]);
  const follow = useFollow(live.lines.length);
  const currentId = at >= 0 && at < matches.length ? matches[at] : null;
  useEffect(() => { setAt(matches.length ? matches.length - 1 : -1); }, [query, matches.length]);
  useEffect(() => {
    if (!currentId) return;
    follow.setFollowing(false);
    document.getElementById(`live-line-${currentId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // follow.setFollowing is a stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);
  const line = stateLine(live.on, live.state, null, live.lines.length === 0);
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Live transcript</h2>
          <div className="flex items-center gap-2">
            <Switch on={live.on} onChange={(v) => void live.setOn(v)} />
            <button type="button" onClick={onClose} aria-label="Close live transcript" className={`grid h-8 w-8 place-items-center rounded-full text-black hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}><X className="h-4 w-4" /></button>
          </div>
        </div>
      }
      bodyClassName="relative flex min-h-0 flex-1 flex-col"
    >
      {live.on && <SearchBar query={query} setQuery={setQuery} label={matchLabel(at, matches.length, query)} step={(d) => setAt((i) => stepMatch(i, matches.length, d))} disabled={!matches.length} />}
      {(line || live.notice) && <p role="status" className="mx-4 mt-3 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-[#4A4E55]" data-testid="live-state">{live.notice ?? line}</p>}
      <div ref={follow.box} onScroll={follow.onScroll} aria-live="polite" aria-label="Live transcript lines" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <ol className="space-y-1">
          {live.lines.map((l) => <Line key={l.id} line={l} query={query} current={l.id === currentId} marked={Boolean(live.highlights[l.id])} onMark={() => void live.toggleHighlight(l.id)} />)}
        </ol>
      </div>
      {!follow.following && (
        <button type="button" onClick={() => follow.setFollowing(true)} className={`absolute bottom-3 left-1/2 -translate-x-1/2 ${BTN_SECONDARY}`}>
          <ArrowDown size={14} aria-hidden /> Jump to latest
        </button>
      )}
    </Sheet>
  );
}
