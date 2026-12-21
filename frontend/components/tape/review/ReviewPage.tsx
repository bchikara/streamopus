'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isFailure, openReview, reviewComments, reviewDownload, reviewHere, reviewViewed, type Failure, type ReviewInfo } from '@/lib/review/api';
import { placeFromServer, threadsOf } from '@/lib/review/anchors';
import { reviewerKey, saveName, savedName } from '@/lib/review/reviewer';
import type { CommentSet, Moment } from '@/lib/review/types';
import { tapeFontVars } from '../fonts';
import { CommentComposer } from './CommentComposer';
import { CommentThreads, type ThreadActions } from './CommentThreads';
import { ReviewPlayer, type ReviewPlayerHandle } from './ReviewPlayer';
import { ReviewApproval } from './ReviewApproval';
import { LoadFailed } from '../states/LoadFailed';
import { PasswordGate } from './PasswordGate';
import { AnnotationLayer } from './AnnotationLayer';
import type { Shape } from '@/lib/review/annotations';
import { Download } from 'lucide-react';
import { FOCUS } from '../ui';
import { ReportLink } from '../trust/ReportLink';
import { failureOfStatus } from '@/lib/net/loadError';
import type { LinkApproval } from '@/lib/approvals/api';
import { ClosedLinkAccess } from '../access/ClosedLinkAccess';
import { ReplyEmailOptIn } from '../access/ReplyEmailOptIn';
import { SLOW_POLL_MS, useReviewSocket } from '@/lib/review/live';

/**
 * The page behind a review link (/review/<token>). Frame.io's and Loom's
 * review: the video on the left, the comments beside it, no account wall.
 * Someone without an account types a name once (kept in this browser) and
 * comments at the player's time; they can remove their own comments. A view
 * only link shows the comments without a box. A turned-off or expired link
 * says so in one calm line. Comments arrive live (Figma, Frame.io): the
 * link's socket nudges and the page reads them again (lib/review/live.ts);
 * a slow poll covers a dropped socket.
 */

function Closed({ title, line, children }: { title: string; line: string; children?: React.ReactNode }) {
  return (
    <div className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <div className="mx-auto max-w-[560px] px-5 py-24 text-center" data-testid="review-closed">
        <p className="font-tape-display text-[26px] font-medium tracking-[-0.02em]">{title}</p>
        <p className="mt-2 text-[15px] text-[#4A4E55]">{line}</p>
        {children}
      </div>
    </div>
  );
}

function useReview(token: string) {
  const key = useMemo(() => (typeof window === 'undefined' ? null : reviewerKey()), []);
  const [info, setInfo] = useState<ReviewInfo | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [problem, setProblem] = useState('');
  // A stacked link's chosen version (collab-link-version-stack); null = the newest.
  const [v, setV] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await openReview(token, key, savedName(), v);
    if (isFailure(r)) { setFailure(r); return; }
    setFailure(null);
    setInfo(r);
  }, [token, key, v]);
  const refresh = useCallback(async () => {
    const r = await reviewComments.read(token, key, v);
    if (isFailure(r)) { if (r.status === 410 || r.status === 404 || r.status === 401) setFailure(r); return; }
    setInfo((cur) => (cur ? { ...cur, ...r } : cur));
  }, [token, key, v]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, SLOW_POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);
  const open = info !== null && failure === null;
  const live = useReviewSocket(token, open, () => void refresh(), (why) => void (why === 'changed' ? refresh() : load()));
  const apply = useCallback(async (p: Promise<CommentSet | Failure>): Promise<boolean> => {
    const r = await p;
    if (isFailure(r)) { setProblem(r.error); if (r.status === 410 || r.status === 401) setFailure(r); return false; }
    setProblem('');
    setInfo((cur) => (cur ? { ...cur, ...r } : cur));
    return true;
  }, []);
  const setApproval = useCallback((approval: LinkApproval) => setInfo((cur) => (cur ? { ...cur, approval } : cur)), []);
  return { key, info, failure, problem, apply, setApproval, load, setV, live };
}

const HERE_MS = 20_000;

/**
 * Tells the editor who is watching (collab-coediting phase 2; Google Docs
 * lists people on a shared link beside the editors): a beat every 20 s while
 * the page is shown, `gone` when it is hidden or closed. Nothing on this page
 * changes because of it.
 */
function useHere(token: string, key: string | null, name: string, open: boolean) {
  const latest = useRef(name);
  latest.current = name;
  useEffect(() => {
    if (!open) return;
    const beat = () => { if (document.visibilityState === 'visible') void reviewHere(token, key, latest.current); };
    const leave = () => { void reviewHere(token, key, latest.current, true); };
    const onVisible = () => { if (document.visibilityState === 'visible') beat(); else leave(); };
    beat();
    const id = window.setInterval(beat, HERE_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', leave);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pagehide', leave); leave(); };
  }, [token, key, open]);
}

export function ReviewPage({ token }: { token: string }) {
  const { key, info, failure, problem, apply, setApproval, load, setV, live } = useReview(token);
  const player = useRef<ReviewPlayerHandle>(null);
  const [name, setName] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const [, setT] = useState(0);
  useEffect(() => { setName(savedName()); setFocus(new URLSearchParams(window.location.search).get('comment')); }, []);
  const onTime = useCallback((sec: number) => setT(sec), []);
  const viewed = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [dlProblem, setDlProblem] = useState('');
  const onFirstPlay = useCallback(() => { if (viewed.current) return; viewed.current = true; void reviewViewed(token, key, savedName()); }, [token, key]);
  const threads = useMemo(() => threadsOf(info?.comments ?? [], placeFromServer), [info?.comments]);
  const asName = info?.me ? info.me.name ?? 'You' : name.trim();
  useHere(token, key, info?.me ? '' : name.trim(), Boolean(info));
  const actions: ThreadActions = {
    reply: (parentId, body) => apply(reviewComments.post(token, key, asName, body, { parentId }, info?.version)),
    resolve: async (id, resolved) => { await apply(reviewComments.resolve(token, key, id, resolved, info?.version)); },
    remove: async (id) => { await apply(reviewComments.remove(token, key, id, info?.version)); },
  };
  const now = () => { player.current?.pause(); return player.current?.time() ?? 0; };
  // fetch, not a plain link: the reviewer key rides in a header so the owner's activity names them (backend getReviewDownload ?json=1).
  const download = async () => {
    const r = await reviewDownload(token, key, asName, info?.version);
    if (isFailure(r)) { setDlProblem(r.error); return; }
    setDlProblem('');
    window.location.assign(r.url);
  };
  const send = async (body: string, m: Moment | null, opts: { shapes?: Shape[] }) => {
    if (!info?.me) saveName(name);
    return apply(reviewComments.post(token, key, asName, body, { ...(m ?? { at: now() }), ...(opts.shapes ? { shapes: opts.shapes } : {}) }, info?.version));
  };

  if (failure && failure.status === 401) return <PasswordGate token={token} onOpen={() => void load()} />;
  if (failure && failure.status === 410) return <Closed title="This review link is not working any more" line={failure.error}><div className="text-left"><ClosedLinkAccess token={token} /></div></Closed>;
  if (failure && failure.status === 404) return <Closed title="This review link is not valid" line="Check that the whole link was copied, or ask for a new one." />;
  return (
    <div data-testid="review-page" data-live={live ? 'on' : 'off'} className={`${tapeFontVars} min-h-dvh bg-white font-tape text-black antialiased`}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#E3E5E8] py-3 pl-[max(env(safe-area-inset-left),20px)] pr-[max(env(safe-area-inset-right),20px)] max-sm:pl-[max(env(safe-area-inset-left),16px)] max-sm:pr-[max(env(safe-area-inset-right),16px)]">
        <span className="rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 text-[13px] font-bold">Cue</span>
        <h1 className="min-w-0 truncate text-[16px] font-semibold" data-testid="review-title">{info?.title ?? 'Review'}</h1>
        {info && info.versions.length > 1 && (
          // Frame.io's version stack: one link, a version picker by the title; comments stay with their version.
          <select value={info.version ?? ''} onChange={(e) => { const pick = info.versions.find((x) => x.id === e.target.value); setV(pick && !pick.latest ? pick.id : null); }}
            aria-label="Version" data-testid="review-version" className={`shrink-0 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium ${FOCUS}`}>
            {info.versions.map((x) => <option key={x.id} value={x.id}>{`v${x.number}${x.latest ? ' (newest)' : ''} · ${new Date(x.at).toLocaleDateString()}`}</option>)}
          </select>
        )}
        {info?.canDownload && (
          // Frame.io and Vimeo: Download sits by the title, only when the sender allowed it.
          <button type="button" onClick={() => void download()} data-testid="review-download" className={`ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}><Download size={13} aria-hidden /> Download</button>
        )}
        {info && <span className={`${info.canDownload ? '' : 'ml-auto '}shrink-0 text-[13px] text-[#6B6F76]`}>{info.access === 'comment' ? 'You can comment' : 'View only'}{info.expiresAt ? ` · until ${new Date(info.expiresAt).toLocaleDateString()}` : ''}</span>}
      </header>
      {!info && !failure && <p className="px-5 py-16 text-center text-[15px] text-[#6B6F76]">Opening the review…</p>}
      {!info && failure && (
        <div className="mx-auto max-w-[560px] px-5 py-16">
          <LoadFailed error={failureOfStatus(failure.status, failure.error)} what="this review" onRetry={() => void load()} />
        </div>
      )}
      {info && (
        <main className="mx-auto grid max-w-[1280px] gap-8 px-4 py-6 pb-[max(env(safe-area-inset-bottom),24px)] sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <ReviewPlayer ref={player} video={info.media.video} audio={info.media.audio} onTime={onTime} onFirstPlay={onFirstPlay} onPlaying={setPlaying} overlay={<AnnotationLayer playing={playing} />} />
          <aside className="space-y-4" data-testid="review-comments">
            {info.approval && <ReviewApproval token={token} reviewerKey={key} name={asName} approval={info.approval} onChange={setApproval} />}
            <h2 className="text-[15px] font-semibold">Comments</h2>
            {info.can.comment
              ? <CommentComposer people={info.people} now={now} askName={info.me ? undefined : { value: name, onChange: setName }} placeholder="Comment at the player's time" drawable={Boolean(info.media.video)} onSend={send} />
              : <p className="rounded-[14px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-[#4A4E55]">This link is for watching. Ask the owner for a link that allows comments.</p>}
            {info.can.comment && !info.me && <ReplyEmailOptIn token={token} reviewerKey={key} />}
            {(problem || dlProblem) && <p role="status" className="text-[13px] text-[#C42A14]">{problem || dlProblem}</p>}
            <CommentThreads threads={threads} people={info.people} canComment={info.can.comment && Boolean(asName)} actions={actions} onSeek={(sec) => player.current?.seek(sec)} focus={focus} />
          </aside>
        </main>
      )}
      {info && <footer className="mx-auto flex max-w-[1280px] justify-end px-4 pb-[max(env(safe-area-inset-bottom),24px)] sm:px-6"><ReportLink target={{ kind: 'review', token }} /></footer>}
    </div>
  );
}
