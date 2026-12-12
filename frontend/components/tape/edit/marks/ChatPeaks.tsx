'use client';

import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { sourceToEdited } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { PAD_X, RULER_H } from '../timeline/geometry';

/**
 * Where the live chat spiked during the take (tracker viral-chat-peaks,
 * backend services/chatPeaks.ts). Twitch's stream summary and StreamElements'
 * chat stats draw the chat rate as a line with spikes, because a burst of
 * messages is the audience reacting; creators clip from there. Here each
 * peak is a small chat pill in the marker strip at the moment it started,
 * as wide as the burst lasted, with "Chat spiked: 9x the usual rate" on hover
 * and for screen readers. Clicking jumps there. Peaks never move or get
 * edited (they are what happened); a peak inside a cut part is hidden like
 * any marker. A take with no saved chat simply has none.
 */

export interface ChatPeakMark { at: number; end: number; count: number; ratio: number }

function readPeaks(raw: unknown): ChatPeakMark[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p: unknown) => {
    const x = p as Partial<ChatPeakMark> | null;
    const ok = x && [x.at, x.end, x.count, x.ratio].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    return ok ? [{ at: x.at as number, end: Math.max(x.at as number, x.end as number), count: x.count as number, ratio: x.ratio as number }] : [];
  });
}

export function useChatPeaks(recordingId: string): ChatPeakMark[] {
  const [peaks, setPeaks] = useState<ChatPeakMark[]>([]);
  useEffect(() => {
    let alive = true;
    void (api.get(`/api/recordings/${encodeURIComponent(recordingId)}/chat-peaks`) as Promise<{ success?: boolean; peaks?: unknown }>).then((r) => {
      if (alive && r.success) setPeaks(readPeaks(r.peaks));
    });
    return () => { alive = false; };
  }, [recordingId]);
  return peaks;
}

const times = (r: number) => (r >= 10 ? Math.round(r) : Number(r.toFixed(1)));

export function ChatPeaks({ editor, pps, from, to }: { editor: Editor; pps: number; from: number; to: number }) {
  const peaks = useChatPeaks(editor.source.recordingId);
  const doc = editor.store.doc;
  return (
    <>
      {peaks.map((p) => {
        const start = sourceToEdited(doc, p.at);
        if (start === null) return null;
        const end = sourceToEdited(doc, p.end) ?? start;
        const x = PAD_X + start * pps;
        const w = Math.max(16, (end - start) * pps);
        if (x + w < from || x > to) return null;
        const say = `Chat spiked: ${times(p.ratio)}x the usual rate, ${p.count} messages in 10 seconds, at ${timecode(start)}`;
        return (
          <button key={p.at} type="button" data-role="button" data-testid="edit-chat-peak" title={say} aria-label={`${say}. Jump there.`}
            onPointerDown={(e) => e.stopPropagation()} onClick={() => editor.player.seek(start)}
            className={`absolute z-[2] flex h-[16px] items-center gap-0.5 rounded-full border border-black bg-[#F7FCE0] px-1 text-[10px] font-semibold leading-none text-black hover:bg-[#C7F000] ${FOCUS}`}
            style={{ left: x, width: w, top: RULER_H + 2 }}>
            <MessageCircle size={9} aria-hidden /><span className="truncate">{times(p.ratio)}x</span>
          </button>
        );
      })}
    </>
  );
}
