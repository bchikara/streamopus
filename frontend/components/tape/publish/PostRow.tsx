'use client';

import { ApprovalPanel } from '../approvals/ApprovalPanel';
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP as CHIP_QUIET, FOCUS } from '../ui';
import { EditPostDialog } from './EditPostDialog';
import { PublishComposer } from './PublishComposer';
import { cancelPost, retryPost, startReconnect, type Post } from '@/lib/social/socialApi';
import { postFixes, statusWords, type Tone } from '@/lib/social/postStatus';
import { PlatformMark } from './PlatformMark';
import { aiChip } from '@/lib/social/aiLabel';
import { useUndoDelete } from '@/lib/trash/useUndoDelete';

/**
 * One post with its status in place (Vercel's deployment rows): label and a
 * plain line, progress while it uploads, the link once published, the
 * reason and its fix when it failed. Nothing about it blocks the page.
 * Buffer's failed post: a red "Failed" tag with the platform's reason and one
 * fix by why it failed (Edit for a rule it broke, Reconnect for lost access,
 * otherwise Try again). A post held for a reconnect is amber, not red: it
 * stays in the queue (Buffer's paused queue). A short failure Cue retries by
 * itself reads "Retrying" with the time, never an attempt counter.
 */

const CHIP: Record<Tone, string> = {
  quiet: 'bg-[#F6F7F8] text-[#2B2E33] ring-1 ring-[#E3E5E8]',
  busy: 'bg-white text-black ring-[1.5px] ring-black',
  done: 'bg-[#C7F000] text-black',
  failed: 'bg-[#FF3B1F] text-black',
  held: 'bg-[#FFF1C2] text-[#2B2E33] ring-1 ring-[#E8C766]',
};

type Run = (fn: () => Promise<{ ok: boolean; message?: string }>) => Promise<void>;

/** Edit / Try again / Reconnect / Cancel: the fixes this post's state allows. */
/** The words a post went out with, to start a cross-post from. */
function postWords(post: Post): string {
  const f = post.fields ?? {};
  for (const k of ['caption', 'commentary', 'text', 'description']) if (typeof f[k] === 'string' && (f[k] as string).trim()) return f[k] as string;
  return post.title;
}

function PostActions({ post, busy, run, onChange }: { post: Post; busy: boolean; run: Run; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [crossing, setCrossing] = useState(false);
  const fixes = postFixes(post);
  // Uploading: Cancel stops it. Never sent (scheduled, waiting, failed, cancelled): Delete moves it to the Trash with Undo (Buffer, Gmail).
  const canCancel = post.status === 'uploading';
  const canDelete = post.status === 'scheduled' || post.status === 'waiting' || post.status === 'failed' || post.status === 'cancelled';
  const undoToast = useUndoDelete();
  const remove = () => run(async () => {
    const r = await cancelPost(post.id);
    if (r.ok && r.value === 'trashed') undoToast('the post', [{ kind: 'post', id: post.id }], onChange);
    return r;
  });
  const canEdit = Boolean(post.fields) && (post.status === 'scheduled' || post.status === 'waiting' || post.status === 'failed');
  const failed = post.status === 'failed';
  return (
    <span className="flex flex-wrap items-center gap-2">
      {post.url && (post.status === 'published' || post.status === 'processing') && (
        <a href={post.url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[14px] font-medium underline ${FOCUS}`}>Open <ExternalLink size={13} aria-hidden /></a>
      )}
      {fixes.includes('reconnect') && <button type="button" disabled={busy} onClick={() => { void run(() => startReconnect(post.platform)); }} className={BTN_PRIMARY_SM} data-testid={`post-reconnect-${post.id}`}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Reconnect</button>}
      {canEdit && !(failed && fixes.includes('reconnect')) && <button type="button" disabled={busy} onClick={() => setEditing(true)} className={BTN_SECONDARY} data-testid="post-edit">Edit</button>}
      {editing && <EditPostDialog post={post} open={editing} onClose={() => setEditing(false)} onSaved={onChange} />}
      {fixes.includes('retry') && <button type="button" disabled={busy} onClick={() => { void run(() => retryPost(post.id)); }} className={BTN_SECONDARY} data-testid={`post-retry-${post.id}`}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Try again</button>}
      {canCancel && <button type="button" disabled={busy} onClick={() => { void run(() => cancelPost(post.id)); }} className={BTN_SECONDARY}>Cancel</button>}
      {canDelete && <button type="button" disabled={busy} onClick={() => { void remove(); }} className={BTN_SECONDARY} data-testid={`post-delete-${post.id}`}>Delete</button>}
      {post.status !== 'cancelled' && <button type="button" onClick={() => setCrossing(true)} className={BTN_SECONDARY} data-testid="post-crosspost">Cross-post</button>}
      {crossing && <PublishComposer source={{ kind: post.source.kind, id: post.source.id }} open={crossing} onClose={() => setCrossing(false)} seed={postWords(post)} />}
    </span>
  );
}

export function PostRow({ post, onChange, compact = false, highlighted = false }: { post: Post; onChange: () => void; compact?: boolean; highlighted?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const w = statusWords(post);
  const ai = aiChip(post);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: 'center' });
  }, [highlighted]);
  const run: Run = async (fn) => {
    setBusy(true); setProblem('');
    const r = await fn();
    setBusy(false);
    if (!r.ok) setProblem(r.message ?? 'That did not work. Try again.');
    onChange();
  };
  return (
    <li ref={ref} id={`post-${post.id}`} data-testid="post-row" data-post-id={post.id} data-status={post.status} data-hold={post.hold} data-highlighted={highlighted ? 'true' : undefined}
      className={`flex flex-wrap items-start justify-between gap-3 py-3 ${highlighted ? '-mx-3 rounded-[16px] px-3 ring-2 ring-black' : ''}`}>
      <span className="flex min-w-0 items-start gap-3">
        <PlatformMark platform={post.platform} size={32} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{post.title || post.source.name}</span>
          <span className="block text-[14px] text-[#6B6F76]">{post.accountName}{compact ? '' : ` · from ${post.source.name}`}</span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-[14px]" data-testid={`post-status-${post.id}`} data-tone={w.tone}>
            <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${CHIP[w.tone]}`}>{w.label}</span>
            {post.queued && post.status === 'scheduled' && <span className={CHIP_QUIET}>Queue</span>}
            {ai && <span className={CHIP_QUIET} title={ai.title} data-testid="post-ai-label">{ai.label}</span>}
            <span className={w.tone === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'} aria-live="polite">{w.line}</span>
          </span>
          {post.status === 'uploading' && !post.nextTryAt && (
            <span className="mt-2 block h-1.5 w-full max-w-[280px] overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-label="Upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(post.progress * 100)}>
              <span className="block h-full rounded-full bg-black transition-[width]" style={{ width: `${Math.round(post.progress * 100)}%` }} />
            </span>
          )}
          {post.notes.map((n) => <span key={n} className="mt-1 block text-[13px] text-[#6B6F76]">{n}</span>)}
          {problem && <span role="alert" className="mt-1 block text-[14px] text-[#C42A14]">{problem}</span>}
          {/* Held for approval (Canva's design approval, Buffer's "awaiting approval" in the queue): decided in place on the row, never a modal. */}
          {post.hold === 'approval' && <ApprovalPanel kind="post" id={post.id} className="mt-2 max-w-[520px]" onStatus={(s) => { if (s === 'approved') onChange(); }} />}
        </span>
      </span>
      <PostActions post={post} busy={busy} run={run} onChange={onChange} />
    </li>
  );
}
