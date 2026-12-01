'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Brain } from 'lucide-react';
import { rememberLine } from '@/lib/meeting/memory';
import { fetchMeetingMemory, saveMeetingMemory, type MeetingMemoryState } from '@/lib/meeting/memoryApi';
import { FOCUS } from '../../ui';

/**
 * Whether this meeting is in your memory, as one calm line under its title
 * (ChatGPT's "Memory updated" marker: small, beside the content, with the way
 * to undo it right there, never a dialog). The host's meetings are
 * remembered by default and can be forgotten here; anyone else who can read
 * the meeting may choose to remember it. Nobody else sees the choice.
 */

const LINK = `rounded font-medium text-black underline underline-offset-2 hover:no-underline ${FOCUS}`;

export function MeetingMemoryLine({ meetingId }: { meetingId: string }) {
  const [s, setS] = useState<MeetingMemoryState | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetchMeetingMemory(meetingId);
    const b = r.body;
    if (r.ok && b && b.signedIn !== false) setS({ enabled: Boolean(b.enabled), remembered: Boolean(b.remembered), count: b.count ?? 0 });
  }, [meetingId]);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  const change = async (remember: boolean) => {
    setBusy(true);
    setProblem(null);
    const r = await saveMeetingMemory(meetingId, remember);
    setBusy(false);
    if (!r.ok || !r.body) { setProblem(r.body?.message ?? 'Could not change that. Try again.'); return; }
    setS({ enabled: Boolean(r.body.enabled), remembered: Boolean(r.body.remembered), count: r.body.count ?? 0 });
  };
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[#4A4E55]" data-testid="meeting-memory-line">
      <Brain size={14} aria-hidden className="shrink-0" />
      <span>{rememberLine(s)}</span>
      {s.enabled && (s.remembered
        ? <button type="button" disabled={busy} onClick={() => void change(false)} className={LINK} data-testid="meeting-memory-forget">Forget this meeting</button>
        : <button type="button" disabled={busy} onClick={() => void change(true)} className={LINK} data-testid="meeting-memory-remember">Remember this meeting</button>)}
      <Link href="/dashboard/library?tab=meetings&view=memory" className={LINK}>See memory</Link>
      {problem && <span role="status">{problem}</span>}
    </p>
  );
}
