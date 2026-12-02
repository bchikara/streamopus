'use client';

import { useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { BTN_SECONDARY, CHIP as CHIP_QUIET, FOCUS } from '../ui';
import { EditPostDialog } from './EditPostDialog';
import { cancelPost, retryPost, type Post } from '@/lib/social/socialApi';
import { statusWords, type Tone } from '@/lib/social/postStatus';
import { PlatformMark } from './PlatformMark';
import { aiChip } from '@/lib/social/aiLabel';

/**
 * One post with its status in place (Vercel's deployment rows): label and a
 * plain line, progress while it uploads, the link once published, the
 * reason and Try again when it failed. Nothing about it blocks the page.
 */

const CHIP: Record<Tone, string> = {
  quiet: 'bg-[#F6F7F8] text-[#2B2E33] ring-1 ring-[#E3E5E8]',
  busy: 'bg-white text-black ring-[1.5px] ring-black',
  done: 'bg-[#C7F000] text-black',
  failed: 'bg-[#FF3B1F] text-white',
};

export function PostRow({ post, onChange, compact = false }: { post: Post; onChange: () => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const w = statusWords(post);
  const ai = aiChip(post);
  const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    setBusy(true); setProblem('');
    const r = await fn();
    setBusy(false);
    if (!r.ok) setProblem(r.message ?? 'That did not work. Try again.');
    onChange();
  };
  const canCancel = post.status === 'scheduled' || post.status === 'waiting' || post.status === 'uploading';
  const [editing, setEditing] = useState(false);
  const canEdit = Boolean(post.fields) && (post.status === 'scheduled' || post.status === 'waiting' || post.status === 'failed');
  return (
    <li data-testid="post-row" data-status={post.status} className="flex flex-wrap items-start justify-between gap-3 py-3">
      <span className="flex min-w-0 items-start gap-3">
        <PlatformMark platform={post.platform} size={32} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{post.title || post.source.name}</span>
          <span className="block text-[14px] text-[#6B6F76]">{post.accountName}{compact ? '' : ` · from ${post.source.name}`}</span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-[14px]">
            <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${CHIP[w.tone]}`}>{w.label}</span>
            {post.queued && post.status === 'scheduled' && <span className={CHIP_QUIET}>Queue</span>}
            {ai && <span className={CHIP_QUIET} title={ai.title} data-testid="post-ai-label">{ai.label}</span>}
            <span className={w.tone === 'failed' ? 'text-[#C42A14]' : 'text-[#4A4E55]'} aria-live="polite">{w.line}</span>
          </span>
          {post.status === 'uploading' && (
            <span className="mt-2 block h-1.5 w-full max-w-[280px] overflow-hidden rounded-full bg-[#E3E5E8]" role="progressbar" aria-label="Upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(post.progress * 100)}>
              <span className="block h-full rounded-full bg-black transition-[width]" style={{ width: `${Math.round(post.progress * 100)}%` }} />
            </span>
          )}
          {post.notes.map((n) => <span key={n} className="mt-1 block text-[13px] text-[#6B6F76]">{n}</span>)}
          {problem && <span role="alert" className="mt-1 block text-[14px] text-[#C42A14]">{problem}</span>}
        </span>
      </span>
      <span className="flex items-center gap-2">
        {post.url && (post.status === 'published' || post.status === 'processing') && (
          <a href={post.url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[14px] font-medium underline ${FOCUS}`}>Open <ExternalLink size={13} aria-hidden /></a>
        )}
        {canEdit && <button type="button" disabled={busy} onClick={() => setEditing(true)} className={BTN_SECONDARY} data-testid="post-edit">Edit</button>}
        {editing && <EditPostDialog post={post} open={editing} onClose={() => setEditing(false)} onSaved={onChange} />}
        {post.status === 'failed' && <button type="button" disabled={busy} onClick={() => { void run(() => retryPost(post.id)); }} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Try again</button>}
        {canCancel && <button type="button" disabled={busy} onClick={() => { void run(() => cancelPost(post.id)); }} className={BTN_SECONDARY}>Cancel</button>}
      </span>
    </li>
  );
}
