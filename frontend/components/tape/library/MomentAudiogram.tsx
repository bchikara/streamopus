'use client';

import { useState } from 'react';
import { AudioLines } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_SECONDARY, INPUT } from '../ui';
import type { Moment, SessionTake } from './data';

/**
 * Starting an audiogram from the moments list (Riverside Magic Audiograms:
 * one press from a clip, the brand's look, adjust after; Headliner: any part
 * of an episode). From a moment it is made at once with that moment's start,
 * end and captions; from a take it opens as a draft on the take's first half
 * minute, to set the part and look before making it. Either way it becomes a
 * row of this list, with its progress and downloads like every clip.
 */

interface Made { id: string; recordingId: string; title: string; startSec: number; endSec: number; status: string; score?: number }
type Reply = { success?: boolean; message?: string; clip?: Made };

const toMoment = (c: Made): Moment => ({ id: c.id, takeId: c.recordingId, title: c.title, startSec: c.startSec, endSec: c.endSec, score: c.score ?? null, status: c.status, kind: 'audiogram', files: [] });

/** Creates the audiogram; the new row, or the message to show. */
export async function makeAudiogram(body: { clipId: string; render: true } | { recordingId: string }): Promise<Moment | string> {
  const r = (await api.post('/api/clips/audiogram', body)) as Reply;
  if (!r.success || !r.clip) return r.message ?? 'Could not make the audiogram. Try again.';
  return toMoment(r.clip);
}

/** "Make an audiogram" above the list, with the take to use when the session has several. */
export function AudiogramStart({ takes, onMade }: { takes: SessionTake[]; onMade: (m: Moment) => void }) {
  const [take, setTake] = useState(takes[0]?.id ?? '');
  const [state, setState] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });
  if (!takes.length) return null;
  const start = async () => {
    setState({ busy: true, note: '' });
    const made = await makeAudiogram({ recordingId: take || takes[0].id });
    if (typeof made === 'string') { setState({ busy: false, note: made }); return; }
    setState({ busy: false, note: '' });
    onMade(made);
  };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="audiogram-start">
      {takes.length > 1 && (
        <select aria-label="Take for the audiogram" value={take} onChange={(e) => setTake(e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
          {takes.map((t, i) => <option key={t.id} value={t.id}>Take {i + 1}</option>)}
        </select>
      )}
      <button type="button" onClick={() => { void start(); }} disabled={state.busy} className={BTN_SECONDARY}>
        <AudioLines size={14} aria-hidden /> {state.busy ? 'Starting…' : 'Make an audiogram'}
      </button>
      <span className="text-[13px] text-[#6B6F76]" role="status">{state.note || 'A waveform video of the sound, for sharing a moment without the picture.'}</span>
    </div>
  );
}

/** "Audiogram" on a moment's row: makes one straight away from that moment. */
export function AudiogramFromMoment({ moment, onMade }: { moment: Moment; onMade: (m: Moment) => void }) {
  const [state, setState] = useState<{ busy: boolean; failed: string }>({ busy: false, failed: '' });
  const go = async () => {
    setState({ busy: true, failed: '' });
    const made = await makeAudiogram({ clipId: moment.id, render: true });
    if (typeof made === 'string') { setState({ busy: false, failed: made }); return; }
    setState({ busy: false, failed: '' });
    onMade(made);
  };
  return (
    <>
      <button type="button" onClick={() => { void go(); }} disabled={state.busy} className={BTN_SECONDARY} title="A waveform video of this moment's sound">
        <AudioLines size={14} aria-hidden /> Audiogram
      </button>
      {state.failed && <span className="text-[13px] text-[#C42A14]" role="status">{state.failed}</span>}
    </>
  );
}
