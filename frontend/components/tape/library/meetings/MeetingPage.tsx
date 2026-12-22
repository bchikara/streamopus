'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { tapeFontVars } from '../../fonts';
import { AppBar } from '../../app/AppBar';
import { LoadFailed } from '../../states/LoadFailed';
import { SessionSkeleton } from '../../states/Skeleton';
import { BTN_SECONDARY, FOCUS } from '../../ui';
import { deleteBody, videoLineText, videoLinkLabel } from '@/lib/meeting/afterCall';
import { trashedOf, useUndoDelete } from '@/lib/trash/useUndoDelete';
import { meetingLength, useMeetingDetail, type MeetingDetail, type MeetingVideo } from './data';
import { MeetingMemoryLine } from './MeetingMemoryLine';
import { MeetingNotes } from './MeetingNotes';
import { MeetingTranscript, type TranscriptFocus } from './MeetingTranscript';

/**
 * One meeting in the Library (Granola and Claude Meetings layout): the notes
 * first (Summary, Decisions, Action items; MeetingNotes.tsx), the full
 * transcript below with search, copy and download. A meeting keeps no audio
 * or video unless the host pressed Record (large meetings): then the page
 * says so and links to the recording in the Library (Zoom's and Teams'
 * meeting recap link to the cloud recording the same way) for those who may
 * open the host's show; anyone else is told it was recorded. Unrecorded, it
 * says so rather than offering a player. A plain call ("Just a call", notes
 * never turned on) has no notes or transcript: one line says so instead of
 * empty sections (Teams' recap of an untranscribed call shows only what
 * exists), and its line reads "Just a call", never "Transcript only"
 * (lib/meeting/afterCall.ts). The Meetings list opens such a call's
 * recording directly; this page is for a link or the address.
 * `?share=<token>` (a teammate opening the host's link) first adds the
 * signed-in person as a reader; `?t=&line=` opens the transcript at a moment.
 */

type ShareOpen = 'none' | 'opening' | 'done' | 'failed';

/** Opens a share link once, then lets the page load; drops the token from the address. */
function useShareOpen(id: string, token: string | null): ShareOpen {
  const [state, setState] = useState<ShareOpen>(token ? 'opening' : 'none');
  useEffect(() => {
    if (!token) return;
    let alive = true;
    void api.post(`/api/meetings/${id}/open-shared`, { token }).then((r) => {
      if (!alive) return;
      setState(r.success ? 'done' : 'failed');
      if (r.success) window.history.replaceState(window.history.state, '', `/dashboard/library/meeting/${id}`);
    });
    return () => { alive = false; };
  }, [id, token]);
  return state;
}

/** What was kept (lib/meeting/afterCall.ts, every notes x recorded case), with the way to the recording when the reader may open it. */
function VideoLine({ live, notes, video }: { live: boolean; notes: boolean; video: MeetingVideo }) {
  const text = videoLineText({ notes, live, state: video.state, where: video.libraryKey ? 'the Library' : "the host's Library" });
  const label = video.libraryKey ? videoLinkLabel(video.state) : null;
  return (
    <p className={`mt-1 text-[13px] ${video.state === 'failed' ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`} data-testid="meeting-video-line">
      {text}
      {label && video.libraryKey && (
        <> <Link href={`/dashboard/library/${video.libraryKey}`} className={`rounded font-medium text-black underline underline-offset-2 ${FOCUS}`}>{label}</Link></>
      )}
    </p>
  );
}

/** A plain call ("Just a call"): no notes or transcript to show, so one calm line instead of empty sections. */
function NoNotes() {
  return (
    <p className="mt-8 rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[15px] text-[#4A4E55]" data-testid="meeting-no-notes">
      No notes for this call. It was just a call, so nothing was transcribed.
    </p>
  );
}

function Header({ m, owner, video }: { m: MeetingDetail; owner: boolean; video: MeetingVideo }) {
  const notes = m.notesOn !== false;
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const undoToast = useUndoDelete();
  const [busy, setBusy] = useState(false);
  const started = new Date(m.startedAt);
  const sec = m.endedAt ? (new Date(m.endedAt).getTime() - started.getTime()) / 1000 : 0;
  const remove = async () => {
    const ok = await confirm({ title: notes ? 'Delete this meeting?' : 'Remove this call?', body: deleteBody({ notes, state: video.state }), confirmLabel: notes ? 'Delete' : 'Remove' });
    if (!ok) return;
    setBusy(true);
    const r = await api.delete(`/api/meetings/${m.id}`);
    const t = trashedOf(r);
    if (!r.success) { setBusy(false); return; }
    // Linear/Gmail: back to the list with Undo in the toast; restoring opens it again.
    if (t) undoToast(`“${m.name}”`, [t], () => router.push(`/dashboard/library/meeting/${m.id}`));
    router.push('/dashboard/library?tab=meetings');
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
        <VideoLine live={m.status === 'live'} notes={notes} video={video} />
      </div>
      {owner && (
        <button type="button" onClick={() => void remove()} disabled={busy} className={BTN_SECONDARY}><Trash2 size={15} aria-hidden /> Delete</button>
      )}
    </div>
  );
}

function Body({ id, focus }: { id: string; focus: TranscriptFocus }) {
  const q = useMeetingDetail(id);
  if (q.error && !q.data) return <div className="mt-6"><LoadFailed error={q.error} what="this meeting" onRetry={q.retry} missing="This meeting isn’t in your library. It may have been deleted." /></div>;
  if (!q.data) return <SessionSkeleton label="Loading this meeting" />;
  const m = q.data.meeting;
  return (
    <>
      <Header m={m} owner={q.data.owner} video={q.data.video} />
      {m.notesOn === false ? <NoNotes /> : (
        <>
          <MeetingMemoryLine meetingId={m.id} />
          <div className="mt-8"><MeetingNotes meetingId={m.id} title={m.name} startedAt={m.startedAt} people={m.people} owner={q.data.owner} /></div>
          <MeetingTranscript title={m.name} lines={m.lines} focus={focus} />
        </>
      )}
    </>
  );
}

export function MeetingPage({ id }: { id: string }) {
  const params = useSearchParams();
  const share = useShareOpen(id, params.get('share'));
  const tRaw = params.get('t');
  const lineParam = params.get('line');
  const focus = useMemo<TranscriptFocus>(() => ({ t: tRaw !== null && tRaw !== '' ? Number(tRaw) : null, line: lineParam }), [tRaw, lineParam]);
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-10">
        <Link href="/dashboard/library?tab=meetings" className={`inline-flex items-center gap-1.5 rounded text-[15px] text-[#4A4E55] hover:text-black ${FOCUS}`}>
          <ArrowLeft size={16} aria-hidden /> Meetings
        </Link>
        {share === 'opening' ? <SessionSkeleton label="Opening the shared meeting" />
          : share === 'failed'
            ? (
              <>
                <p role="status" className="mt-6 rounded-[12px] bg-[#F6F7F8] px-4 py-3 text-[15px] text-[#4A4E55]" data-testid="meeting-share-failed">This link no longer opens the meeting. If it was shared with you before, it is below; if not, ask the host for a new link.</p>
                <Body id={id} focus={focus} />
              </>
            )
            : <Body id={id} focus={focus} />}
      </main>
    </div>
  );
}
