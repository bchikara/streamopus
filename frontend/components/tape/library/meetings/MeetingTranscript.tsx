'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Search } from 'lucide-react';
import { clock, fileName, groupTurns, searchLines, toSrt, toTxt, type MeetingLine } from '@/lib/meeting/files';
import { lineAt } from '@/lib/meeting/notes';
import { BTN_SECONDARY, CHIP, FOCUS } from '../../ui';
import { download } from '../transcriptText';

/**
 * A finished meeting's transcript: turns by speaker with their time, a search
 * that narrows to matching lines and marks the words, Copy, and Download as
 * text or SRT (Otter and Zoom offer both). The same layout as the live panel
 * so it reads the same during and after. A link to a moment (`?t=<ms>&line=<id>`,
 * from Ask and from the notes) scrolls to that line and marks it, like Otter's
 * "jump to this moment".
 */

export interface TranscriptFocus { t: number | null; line: string | null }

function Mark({ text, q }: { text: string; q: string }) {
  const terms = q.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-[#C7F000] px-0.5 text-black">{p}</mark> : <span key={i}>{p}</span>))}</>;
}

function Actions({ title, lines }: { title: string; lines: MeetingLine[] }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(toTxt(title, lines)); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => void copy()} disabled={!lines.length} className={BTN_SECONDARY}>
        {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? 'Copied' : 'Copy'}
      </button>
      <button type="button" onClick={() => download(fileName(title, 'txt'), toTxt(title, lines))} disabled={!lines.length} className={BTN_SECONDARY}>
        <Download size={15} aria-hidden /> Text
      </button>
      <button type="button" onClick={() => download(fileName(title, 'srt'), toSrt(lines), 'application/x-subrip')} disabled={!lines.length} className={BTN_SECONDARY}>
        <Download size={15} aria-hidden /> SRT
      </button>
    </div>
  );
}

function useFocusLine(lines: MeetingLine[], focus: TranscriptFocus | undefined, clearSearch: () => void): string | null {
  const target = useMemo(() => (focus ? lineAt(lines, focus.t, focus.line) : null), [lines, focus]);
  const id = target?.id ?? null;
  useEffect(() => {
    if (!id) return;
    clearSearch();
    const t = window.setTimeout(() => document.getElementById(`line-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    return () => window.clearTimeout(t);
  }, [id, clearSearch]);
  return id;
}

export function MeetingTranscript({ title, lines, focus }: { title: string; lines: MeetingLine[]; focus?: TranscriptFocus }) {
  const [q, setQ] = useState('');
  const clearSearch = useCallback(() => setQ(''), []);
  const focusId = useFocusLine(lines, focus, clearSearch);
  const shown = useMemo(() => searchLines(lines, q), [lines, q]);
  const turns = useMemo(() => groupTurns(shown), [shown]);
  return (
    <section aria-label="Transcript" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-tape-display text-[24px] font-medium">Transcript</h2>
        <Actions title={title} lines={lines} />
      </div>
      <label className={`mt-4 flex max-w-[420px] items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000] ${FOCUS}`}>
        <Search size={16} className="text-[#6B6F76]" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the transcript" aria-label="Search the transcript" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
      </label>
      {q.trim() && <p role="status" className="mt-2 text-[13px] text-[#4A4E55]">{shown.length} matching line{shown.length === 1 ? '' : 's'}</p>}
      {lines.length === 0
        ? <p className="mt-6 rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[15px] text-[#4A4E55]">Nothing was transcribed in this meeting.</p>
        : (
          <ol data-testid="meeting-page-transcript" className="mt-6 max-w-[760px] space-y-5">
            {turns.map((t) => (
              <li key={t.lines[0].id}>
                <p className="flex items-baseline gap-2 text-[14px]"><span className="font-semibold">{t.name}</span><span className="tabular-nums text-[#6B6F76]">{clock(t.startMs)}</span>{t.room && <span className={CHIP} data-testid="meeting-turn-room">{t.room}</span>}</p>
                <p className="mt-1 text-[16px] leading-relaxed">{t.lines.map((l) => (
                  <span key={l.id} id={`line-${l.id}`} data-testid={l.id === focusId ? 'meeting-line-focus' : undefined}
                    className={l.id === focusId ? 'scroll-mt-24 rounded bg-[#C7F000]/50 shadow-[0_0_0_2px_#C7F000]' : 'scroll-mt-24'}>
                    <Mark text={l.text} q={q} />{' '}
                  </span>
                ))}</p>
              </li>
            ))}
          </ol>
        )}
    </section>
  );
}
