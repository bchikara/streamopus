'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Flag, Loader2, Sparkles } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP, FOCUS, INPUT, KBD } from '../ui';
import { act, hide, redraft, saveDraft, sendReply, type InboxComment } from '@/lib/engage/engageApi';
import { CATEGORY_LABEL, canReply, categoryTone, stateLine } from '@/lib/engage/inbox';
import { hideOnPlatformLabel, platformName } from '@/lib/engage/platforms';

/**
 * The reading pane of the comment inbox. Pattern: Superhuman's reading pane
 * and YouTube Studio's inline reply. The comment sits next to the post it is
 * on, the draft is already in an editable box, and the main action is one
 * lime "Send reply" (Cmd/Ctrl+Enter). Nothing goes out without that click.
 * After sending, the pane says so in one line with the link, and the list
 * moves on (resolved state). Spam and abuse get no draft: Hide and Flag are
 * the actions there.
 */

const TONE = { alert: 'bg-[#FF3B1F] text-black', lime: 'bg-[#C7F000] text-black', quiet: 'bg-[#F6F7F8] text-[#2B2E33] ring-1 ring-[#E3E5E8]' } as const;

const DRAFT_NOTE: Record<string, string> = {
  ai: 'Drafted by Cue in your voice. Check it before you send.',
  rules: 'A starting point. Make it yours.',
  person: 'Your draft.',
};

function PostLine({ c }: { c: InboxComment }) {
  return (
    <p className="text-[14px] text-[#4A4E55]">
      {c.post ? <>On <span className="font-medium text-black">{c.post.title}</span>{c.post.source && c.post.source !== c.post.title ? ` · from ${c.post.source}` : ''}</> : 'On one of your posts'}
      {' · '}{c.accountName}
      {c.link && <> · <a href={c.link} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 underline ${FOCUS}`}>Open on {platformName(c.platform)}<ExternalLink size={12} aria-hidden /></a></>}
    </p>
  );
}

type Busy = '' | 'send' | 'draft' | 'other';

export function CommentPane({ c, onChange, onLeave, onText }: {
  c: InboxComment; onChange: (next: InboxComment) => void; onLeave: (next: InboxComment) => void;
  /** The reply as typed, so a bulk send uses what is in the box, not the older saved draft (BulkReplies). */
  onText?: (id: string, text: string) => void;
}) {
  const [text, setText] = useState(c.draft?.text ?? '');
  const [busy, setBusy] = useState<Busy>('');
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setText(c.draft?.text ?? ''); setProblem(''); }, [c.id, c.draft?.text]);
  const replyable = canReply(c.status);
  const quiet = c.category === 'spam' || c.category === 'abuse';
  // Every platform with a comment adapter hides there too (YouTube holds for review; Instagram and Facebook hide).
  const hideLabel = hideOnPlatformLabel(c.platform);

  const run = async (kind: Busy, fn: () => Promise<{ ok: true; value: InboxComment } | { ok: false; message: string }>, leaves: boolean) => {
    setBusy(kind); setProblem('');
    const r = await fn();
    setBusy('');
    if (!r.ok) { setProblem(r.message); return; }
    if (leaves) onLeave(r.value); else onChange(r.value);
  };
  const send = () => { if (text.trim() && busy === '') void run('send', () => sendReply(c.id, text), true); };
  const keepDraft = () => { if (replyable && text !== (c.draft?.text ?? '')) void saveDraft(c.id, text); };

  return (
    <article data-testid="comment-pane" aria-label={`Comment from ${c.author}`} className="rounded-[20px] border-[1.5px] border-black bg-white p-5 sm:p-6">
      <PostLine c={c} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="font-medium">{c.author}</span>
        <span className="text-[14px] text-[#6B6F76]">{new Date(c.writtenAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${TONE[categoryTone(c.category)]}`}>{CATEGORY_LABEL[c.category]}</span>
        {c.reason && <span className="text-[13px] text-[#6B6F76]">{c.reason}</span>}
      </div>
      <p className="mt-3 whitespace-pre-wrap break-words rounded-[14px] bg-[#F6F7F8] p-4 text-[16px] leading-relaxed">{c.text}</p>
      {stateLine(c) && <p role="status" className={`mt-3 text-[14px] ${c.sendError && c.status === 'new' ? 'text-[#C42A14]' : 'text-[#4A4E55]'}`}>{stateLine(c)}</p>}
      {c.reply && <div className="mt-4"><p className="text-[13px] font-medium text-[#6B6F76]">Your reply</p><p className="mt-1 whitespace-pre-wrap rounded-[14px] border border-[#E3E5E8] p-3 text-[15px]">{c.reply.text}</p></div>}

      {replyable && !quiet && (
        <div className="mt-5">
          <label htmlFor={`reply-${c.id}`} className="text-[14px] font-medium">Reply</label>
          <textarea id={`reply-${c.id}`} ref={box} value={text} rows={4} maxLength={1000} onChange={(e) => { setText(e.target.value); onText?.(c.id, e.target.value); }} onBlur={keepDraft}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
            placeholder={c.category === 'question' ? 'Write your answer' : 'Write a reply'} className={`mt-1.5 resize-y ${INPUT}`} />
          <p className="mt-1 text-[13px] text-[#6B6F76]">{c.draft && text === c.draft.text ? DRAFT_NOTE[c.draft.by] : ''}</p>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={() => { void run('draft', () => redraft(c.id), false); }} disabled={busy !== ''} className={BTN_SECONDARY}>
              {busy === 'draft' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Sparkles size={14} aria-hidden />}Write a draft
            </button>
            <button type="button" data-testid="send-reply" onClick={send} disabled={busy !== '' || !text.trim()} className={BTN_PRIMARY}>
              {busy === 'send' && <Loader2 size={15} className="animate-spin" aria-hidden />}Send reply <kbd aria-hidden className={`${KBD} hidden border-black/30 bg-transparent sm:inline-block`}>⌘↵</kbd>
            </button>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="mt-3 text-[14px] text-[#C42A14]">{problem}</p>}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-[#E3E5E8] pt-4">
        {(c.status === 'new' || c.status === 'escalated' || c.status === 'done') && <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => hide(c.id, false), true); }} className={BTN_SECONDARY}>Hide as spam</button>}
        {hideLabel && !c.hiddenOnPlatform && ['new', 'escalated', 'hidden', 'done'].includes(c.status) && (
          <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => hide(c.id, true), true); }} className={BTN_SECONDARY}>{hideLabel}</button>
        )}
        {(c.status === 'new' || c.status === 'hidden' || c.status === 'done') && <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => act(c.id, 'escalate'), true); }} className={BTN_SECONDARY}><Flag size={14} aria-hidden />Flag as abusive</button>}
        {(c.status === 'new' || c.status === 'escalated') && <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => act(c.id, 'done'), true); }} className={BTN_SECONDARY}>Done, no reply</button>}
        {c.status === 'hidden' && <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => act(c.id, 'unhide'), true); }} className={BTN_SECONDARY}>Not spam</button>}
        {(c.status === 'done' || c.status === 'escalated') && <button type="button" disabled={busy !== ''} onClick={() => { void run('other', () => act(c.id, 'reopen'), true); }} className={BTN_SECONDARY}>Reopen</button>}
      </div>
      {c.status === 'escalated' && <p className={`mt-3 ${CHIP} inline-block`}>Report it on the platform too if it breaks its rules.</p>}
    </article>
  );
}
