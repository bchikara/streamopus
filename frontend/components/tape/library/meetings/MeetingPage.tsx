'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { tapeFontVars } from '../../fonts';
import { AppBar } from '../../app/AppBar';
import { LoadFailed } from '../../states/LoadFailed';
import { SessionSkeleton } from '../../states/Skeleton';
import { BTN_SECONDARY, FOCUS } from '../../ui';
import { meetingLength, useMeetingDetail, type MeetingDetail } from './data';
import { MeetingNotes } from './MeetingNotes';
import { MeetingTranscript } from './MeetingTranscript';

/**
 * One meeting in the Library (Granola and Claude Meetings layout): the notes
 * first (Summary, Decisions, Action items; AI, not set up yet), the full
 * transcript below with search, copy and download. A meeting keeps no audio
 * or video, and the page says so rather than offering a player.
 */

function Header({ m, owner }: { m: MeetingDetail; owner: boolean }) {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const started = new Date(m.startedAt);
  const sec = m.endedAt ? (new Date(m.endedAt).getTime() - started.getTime()) / 1000 : 0;
  const remove = async () => {
    const ok = await confirm({ title: 'Delete this meeting?', body: 'The transcript is deleted for good. Nothing else was saved.', confirmLabel: 'Delete' });
    if (!ok) return;
    setBusy(true);
    const r = await api.delete(`/api/meetings/${m.id}`);
    if (r.success) router.push('/dashboard/library?tab=meetings'); else setBusy(false);
  };
  return (
    <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
      {dialog}
      <div className="min-w-0">
        <h1 className="font-tape-display text-[clamp(2rem,4vw,3.2rem)] font-medium leading-[1.05] tracking-[-0.02em]">{m.name}</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">
          {started.toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          {sec > 0 ? ` · ${meetingLength(sec)}` : ''}{m.people.length ? ` · ${m.people.map((p) => p.name).join(', ')}` : ''}
        </p>
        <p className="mt-1 text-[13px] text-[#6B6F76]">{m.status === 'live' ? 'Still open. Lines are added while people talk.' : 'Transcript only. No audio or video was saved.'}</p>
      </div>
      {owner && (
        <button type="button" onClick={() => void remove()} disabled={busy} className={BTN_SECONDARY}><Trash2 size={15} aria-hidden /> Delete</button>
      )}
    </div>
  );
}

export function MeetingPage({ id }: { id: string }) {
  const q = useMeetingDetail(id);
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-10">
        <Link href="/dashboard/library?tab=meetings" className={`inline-flex items-center gap-1.5 rounded text-[15px] text-[#4A4E55] hover:text-black ${FOCUS}`}>
          <ArrowLeft size={16} aria-hidden /> Meetings
        </Link>
        {q.error && !q.data ? <div className="mt-6"><LoadFailed error={q.error} what="this meeting" onRetry={q.retry} missing="This meeting isn’t in your library. It may have been deleted." /></div>
          : !q.data ? <SessionSkeleton label="Loading this meeting" />
            : (
              <>
                <Header m={q.data.meeting} owner={q.data.owner} />
                <div className="mt-8"><MeetingNotes aiAvailable={q.data.aiAvailable} /></div>
                <MeetingTranscript title={q.data.meeting.name} lines={q.data.meeting.lines} />
              </>
            )}
      </main>
    </div>
  );
}
