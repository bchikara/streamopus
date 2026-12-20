'use client';

import { useEffect, useState } from 'react';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, BarChart3, Sparkles, Upload } from 'lucide-react';
import { openAskCue, recordingToPostsTask } from '@/lib/agent/view';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { SafetyNote } from './SafetyNote';
import { TakeUploadNote } from '../home/TakeUploadNote';
import { safetyLine } from '@/lib/recording/takeUploadView';
import { BackupNote } from './BackupNote';
import { TakeTags } from './TakeTags';
import { SessionWhiteboard } from './SessionWhiteboard';
import { SessionFiles } from './SessionFiles';
import { TakeAudio, voicesOf } from './TakeAudio';
import { SessionMoments } from './SessionMoments';
import { QuoteCards } from './QuoteCards';
import { SessionTranscript } from './SessionTranscript';
import { DeleteSession, MoveSession, SessionTitle } from './SessionActions';
import { TakeEdits } from './TakeEdits';
import { TakeReview } from './TakeReview';
import { ShowHistory } from './ShowHistory';
import { canEdit, length, trackUrl, useLibrary, useSessionDetail, when, type Moment, type SessionDetail } from './data';
import { AddRecordings } from './AddRecordings';
import { sessionTabOf, type SessionTab } from '@/lib/nav/oldRoutes';
import { PrepStatus } from './PrepNote';
import { SessionResults } from './SessionResults';
import { MultitrackSync } from './MultitrackSync';
import { StreamReports } from './StreamReport';
import { ViewerRecap } from './ViewerRecap';
import { SessionMake, type MakeTarget } from './SessionMake';
import { TakeEnhance } from './TakeEnhance';
import { TakeStreamChat } from './TakeStreamChat';
import { LoadFailed } from '../states/LoadFailed';
import { QuickActions } from '../tools/QuickActions';
import { useTakeTools } from '../tools/useTakeTools';
import { SessionSkeleton } from '../states/Skeleton';

/**
 * One session, opened. Modes on the same object rather than separate pages
 * (Lightroom's Library/Develop, Resolve's pages): Overview, Transcript, Files,
 * Moments, Review, Chat (viewer chat saved with the take, TakeStreamChat.tsx), History (the show's activity). The chosen take carries across modes.
 * Overview's side column also holds Sound (Enhance audio, TakeEnhance.tsx). `?tab=` opens a mode (old
 * show-page links land here through lib/nav/oldRoutes.ts). Translation and
 * AI voice sit in the Transcript mode; Add recordings brings files into this
 * session's show.
 * Publish arrives as a fourth mode once publishing is real; until then it is
 * not shown. Research: docs/APP_STRUCTURE_RESEARCH.md.
 */

type Mode = SessionTab | 'review' | 'history' | 'results' | 'chat';

function TakePicker({ item, takeId, onTake }: { item: SessionDetail; takeId: string; onTake: (id: string) => void }) {
  if (item.takes.length < 2) return null;
  return (
    <ul className="mb-4 flex flex-wrap gap-2" aria-label="Takes">
      {item.takes.map((t, n) => (
        <li key={t.id}><button type="button" aria-pressed={t.id === takeId} onClick={() => onTake(t.id)} className={`rounded-full border-[1.5px] px-3.5 py-1.5 text-[14px] font-medium ${t.id === takeId ? 'border-black bg-black text-white' : 'border-[#E3E5E8] hover:border-black'} ${FOCUS}`}>Take {n + 1} · {length(t.duration)}</button></li>
      ))}
    </ul>
  );
}

function Overview({ item, takeId, onTake, onMode, onMake, onSynced, runs = 0 }: { item: SessionDetail; takeId: string; onTake: (id: string) => void; onMode: (m: Mode) => void; onMake: (to: MakeTarget) => void; onSynced: () => void; /** Tool runs on this page (tools/useTakeTools.ts): reloads Sound after Clean audio. */ runs?: number }) {
  const take = item.takes.find((t) => t.id === takeId) ?? item.takes[0];
  // Studio takes keep their picture as a track; play the camera (or screen) track that's ready.
  const playable = take.tracks.find((t) => t.type === 'video' && t.status === 'ready' && t.source !== 'screen') ?? take.tracks.find((t) => t.type === 'video' && t.status === 'ready');
  const tracks = item.takes.flatMap((t) => t.tracks);
  const people = Array.from(new Set(tracks.map((t) => t.person)));
  const waiting = item.clips.filter((c) => c.status === 'suggested').length;
  const total = item.takes.reduce((s, t) => s + t.duration, 0);
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        {playable
          ? <video key={playable.id} src={trackUrl(playable.id)} controls preload="metadata" aria-label="Take player" className="aspect-video w-full rounded-[20px] bg-[#2B2E33]" />
          : voicesOf(take).length > 0 ? <TakeAudio key={take.id} take={take} />
          : <div className="grid aspect-video w-full place-items-center rounded-[20px] bg-[#2B2E33] text-[15px] text-white/70">{take.audioOnly ? 'This take has no audio to play yet.' : 'This take has no video to play yet.'}</div>}
        <div className="mt-3"><TakePicker item={item} takeId={take.id} onTake={onTake} /></div>
      </div>
      <aside className="space-y-6">
        <dl className="space-y-3 text-[15px]">
          <div><dt className="text-[13px] text-[#6B6F76]">{item.takes.every((t) => t.prep) ? 'Added' : 'Recorded'}</dt><dd>{when(item.at)}</dd></div>
          <div><dt className="text-[13px] text-[#6B6F76]">Length</dt><dd>{length(total)}{item.takes.length > 1 ? ` across ${item.takes.length} takes` : ''}</dd></div>
          <div><dt className="text-[13px] text-[#6B6F76]">Who was there</dt><dd>{people.join(', ') || 'Nobody recorded'}</dd></div>
          <div><dt className="text-[13px] text-[#6B6F76]">Files</dt><dd>{take.upload ? <TakeUploadNote takeId={take.id} upload={take.upload} onChanged={onSynced} /> : take.safety ? <span className="font-medium">{safetyLine(take.safety).text}</span> : <SafetyNote tracks={tracks.length} ready={tracks.filter((t) => t.status === 'ready').length} failed={tracks.filter((t) => t.status === 'error' || t.status === 'failed').length} showCount />}<BackupNote used={take.backupUsed} /><TakeTags tags={take.tags} /></dd></div>
        </dl>
        {/* One main action (Review moments when some wait, else Edit); the share graphics sit behind Make. The files have their own tab. */}
        <div className="space-y-2">
          {waiting > 0 && <button type="button" onClick={() => onMode('moments')} className={`w-full ${BTN_PRIMARY}`}>Review {waiting} moment{waiting === 1 ? '' : 's'}</button>}
          {canEdit(take) ? <TakeEdits key={take.id} takeId={take.id} main={waiting === 0} /> : take.prep && <PrepStatus prep={take.prep} />}
          <SessionMake takeId={take.id} video={!take.audioOnly} onJump={onMake} />
        </div>
        <div data-tool-target="clean-audio" className="scroll-mt-24"><TakeEnhance key={`enhance-${take.id}-${runs}`} recordingId={take.id} canEdit={canEdit(take)} /></div>
        {take.prep?.multitrack && take.prep.multitrack !== 'error' && (
          <div>
            <h2 className="mb-2 text-[15px] font-semibold">Sync</h2>
            <MultitrackSync key={take.id} recordingId={take.id} onReady={onSynced} />
          </div>
        )}
      </aside>
    </div>
  );
}

/** A session where only the whiteboard was used: say so plainly, then the board (view, PNG, PDF). */
function BoardOnly({ item }: { item: SessionDetail }) {
  return (
    <div data-testid="session-board-only">
      <p className="text-[15px] text-[#4A4E55]">Nothing was recorded in this session. Its whiteboard is saved here{item.board ? ` (${item.board} ${item.board === 1 ? 'page' : 'pages'})` : ''}.</p>
      <SessionWhiteboard sessionId={item.key} name={item.name} />
    </div>
  );
}

export function SessionPage({ sessionKey }: { sessionKey: string }) {
  const { item, status, setItem, q } = useSessionDetail(sessionKey);
  const params = useSearchParams();
  const [adding, setAdding] = useState(false);
  const shows = useLibrary(adding).data?.shows;
  // `?take=<id>` opens the session on that take (the editor's back link returns to the take being edited).
  const asked = params.get('take') ?? '';
  const [takeId, setTakeId] = useState(asked);
  // A review link or comment notification opens the Review tab (?review=1, ?comment=<id>).
  const askedComment = params.get('comment');
  const [mode, setMode] = useState<Mode>(params.get('review') || askedComment ? 'review' : sessionTabOf(params.get('tab')) ?? 'overview');
  // "Make" > Quote card / Audiogram: open Moments, then bring that section into view.
  const [jump, setJump] = useState<MakeTarget | null>(null);
  const onMake = (to: MakeTarget) => { setMode('moments'); setJump(to); };
  useEffect(() => {
    if (!jump || mode !== 'moments') return;
    const el = document.querySelector<HTMLElement>(`[data-testid="${jump}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    el?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    setJump(null);
  }, [jump, mode]);
  const take = item?.takes.find((t) => t.id === takeId) ?? item?.takes[0];
  const onClip = (id: string, s: string) => setItem((cur) => cur && { ...cur, clips: cur.clips.map((c) => (c.id === id ? { ...c, status: s } : c)) });
  const onAddClip = (m: Moment) => setItem((cur) => cur && { ...cur, clips: [m, ...cur.clips.filter((c) => c.id !== m.id)] });
  const waiting = item?.clips.filter((c) => c.status === 'suggested').length ?? 0;
  // Only a whiteboard, no takes: nothing to transcribe, play or cut, so only Overview (the board) and History.
  const boardOnly = Boolean(item && item.takes.length === 0);
  const modes: Array<{ id: Mode; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'transcript', label: 'Transcript' },
    { id: 'files', label: 'Files' },
    // Viewer chat from the stream, saved with the take it arrived in.
    { id: 'chat', label: 'Chat' },
    { id: 'moments', label: waiting ? `Moments (${waiting})` : 'Moments' },
    { id: 'review', label: 'Review' },
    // How what was published from this take did (Grow stage; docs/APP_STRUCTURE_RESEARCH.md: a recap per session).
    { id: 'results', label: 'Results' },
    { id: 'history', label: 'History' },
  ].filter((m) => !boardOnly || m.id === 'overview' || m.id === 'history') as Array<{ id: Mode; label: string }>;
  useEffect(() => { if (boardOnly && mode !== 'overview' && mode !== 'history') setMode('overview'); }, [boardOnly, mode]);
  // Tools on this take: the header's quick actions and ⌘K's context actions open the result here (?tool= from elsewhere).
  const tools = useTakeTools(item && take ? { key: item.key, id: take.id, name: item.name } : null, params.get('tool'), (m) => setMode(m as Mode), mode);

  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="library" commands={tools.commands} />
      <main className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-8 sm:pt-10">
        <Link href={item ? `/dashboard/library?show=${item.showId}` : '/dashboard/library'} className={`inline-flex items-center gap-1.5 rounded text-[15px] text-[#4A4E55] hover:text-black ${FOCUS}`}>
          <ArrowLeft size={16} aria-hidden /> {item ? item.showName : 'Library'}
        </Link>
        {status === 'loading' && <SessionSkeleton />}
        {status === 'missing' && <p className="mt-6 text-[17px]">This session isn’t in your library. It may have been deleted.</p>}
        {status === 'failed' && q.error && <LoadFailed className="mt-6" error={q.error} what="this session" onRetry={q.retry} />}
        {item && (
          <>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
              <h1 className="min-w-0"><SessionTitle item={item} onRenamed={(name) => setItem((cur) => cur && { ...cur, name })} /></h1>
              <div className="flex flex-wrap items-start gap-2">
                {/* The first Ask Cue job (agent-job-recording-to-posts): the panel opens with the task filled in and its cost shown; Start runs it. */}
                {!boardOnly && take && <button type="button" data-testid="session-ask-cue" onClick={() => openAskCue({ task: recordingToPostsTask(item.name) })} className={BTN_SECONDARY}><Sparkles size={15} aria-hidden /> Turn into posts with Ask Cue</button>}
                {!boardOnly && take && <QuickActions align="left" askCue={false} recording={{ key: item.key, id: take.id, name: item.name }} onTake={tools.show} />}
                <button type="button" onClick={() => setAdding(true)} className={BTN_SECONDARY}><Upload size={15} aria-hidden /> Add recordings</button>
                {!boardOnly && <MoveSession item={item} onMoved={(show) => setItem((cur) => cur && { ...cur, showId: show.id, showName: show.name })} />}
                {!boardOnly && !item.key.startsWith('rec-') && <Link href={`/dashboard/engagement/${encodeURIComponent(item.key)}`} data-testid="session-engagement" className={BTN_SECONDARY}><BarChart3 size={15} aria-hidden /> Engagement</Link>}
                {!boardOnly && <DeleteSession item={item} />}
              </div>
            </div>
            <div role="tablist" aria-label="Session" onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]', { activate: true })} className="mt-6 flex gap-1 overflow-x-auto border-b border-[#E3E5E8]">
              {modes.map((m) => (
                <button key={m.id} type="button" role="tab" id={`session-tab-${m.id}`} aria-controls="session-panel" aria-selected={mode === m.id} tabIndex={mode === m.id ? 0 : -1} onClick={() => setMode(m.id)} className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-[15px] font-medium ${mode === m.id ? 'border-black text-black' : 'border-transparent text-[#6B6F76] hover:text-black'} ${FOCUS}`}>{m.label}</button>
              ))}
            </div>
            <div role="tabpanel" id="session-panel" aria-labelledby={`session-tab-${mode}`} className="mt-8">
              {mode === 'overview' && boardOnly && <BoardOnly item={item} />}
              {mode === 'overview' && take && <Overview item={item} takeId={take.id} onTake={setTakeId} onMode={setMode} onMake={onMake} onSynced={q.retry} runs={tools.runs} />}
              {mode === 'transcript' && take && (
                <>
                  <TakePicker item={item} takeId={take.id} onTake={setTakeId} />
                  <SessionTranscript key={`${take.id}-${tools.runs}`} take={take} focusTool={tools.focus ?? undefined} showId={item.showId} people={new Set(take.tracks.map((t) => t.person)).size} onClipMade={onAddClip} onOpenMoments={() => setMode('moments')} />
                </>
              )}
              {mode === 'files' && <SessionFiles takes={item.takes} />}
              {mode === 'files' && <div className="mt-10 space-y-10"><ViewerRecap sessionKey={item.key} /><StreamReports sessionKey={item.key} /></div>}
              {mode === 'history' && <ShowHistory showId={item.showId} showName={item.showName} />}
              {/* The key is the session id unless the take has no session (rec-<id>). */}
              {mode === 'files' && !item.key.startsWith('rec-') && <SessionWhiteboard sessionId={item.key} name={item.name} />}
              {mode === 'review' && take && (
                <>
                  <TakePicker item={item} takeId={take.id} onTake={setTakeId} />
                  <TakeReview key={take.id} take={take} focus={askedComment} />
                </>
              )}
              {mode === 'chat' && take && (
                <>
                  <TakePicker item={item} takeId={take.id} onTake={setTakeId} />
                  <TakeStreamChat key={take.id} takeId={take.id} canDelete />
                </>
              )}
              {mode === 'results' && take && (
                <>
                  <TakePicker item={item} takeId={take.id} onTake={setTakeId} />
                  <div className="mt-6"><SessionResults key={take.id} takeId={take.id} /></div>
                </>
              )}
              {mode === 'moments' && (
                <>
                  <SessionMoments clips={item.clips} takes={item.takes} onChange={onClip} onAdd={onAddClip} />
                  <QuoteCards takes={item.takes} />
                </>
              )}
            </div>
          </>
        )}
      </main>
      {adding && item && shows && <AddRecordings shows={shows} defaultShow={item.showId} onClose={() => setAdding(false)} onDone={q.retry} />}
    </div>
  );
}
