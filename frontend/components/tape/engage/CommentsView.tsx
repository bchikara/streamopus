'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Settings2, Sparkles } from 'lucide-react';
import { COMMENT_TRIAGE_TASK, openAskCue } from '@/lib/agent/view';
import { BTN_SECONDARY, CHECKBOX, FOCUS, FOCUS_INSET, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { RowsSkeleton } from '../states/Skeleton';
import { rovingKeyDown } from '@/lib/a11y/roving';
import type { InboxComment } from '@/lib/engage/engageApi';
import { CATEGORY_LABEL, FILTER_EMPTY, FILTER_LABEL, FILTERS, nextIndex, shortAgo, type InboxFilter } from '@/lib/engage/inbox';
import { useComments, useEngageStatus } from '@/lib/engage/useInbox';
import { engageState, inboxGate, namesOf, platformName } from '@/lib/engage/platforms';
import { comingSoonLine } from '@/lib/availability';
import { ConnectPrompt } from '../states/Availability';
import { CommentPane } from './CommentPane';
import { BulkReplies } from './BulkReplies';
import { sendable } from '@/lib/engage/bulk';
import { EngagerPanel } from './EngagerPanel';
import { EngagePlatforms } from './EngagePlatforms';
import { SentimentPanel } from './SentimentPanel';

/**
 * Publish > Comments: the Engager's inbox. Patterns:
 * - Sprout Social's Smart Inbox: one stream across networks, every comment
 *   tagged with its platform and the post it is on; answering moves it out.
 * - YouTube Studio comments: likely spam is held in its own group instead of
 *   being deleted; an "unanswered questions" view.
 * - Superhuman triage: list and reading pane side by side, j/k to move, the
 *   next comment is selected as soon as one is answered (inbox zero).
 * - Hootsuite: abuse is escalated to teammates rather than answered.
 * - Buffer / Sprout channel rows: every comment platform shows its own state
 *   (EngagePlatforms), so YouTube not being on never hides a working
 *   Instagram or Facebook inbox.
 * - Gmail / Linear bulk select: tick drafted replies and send them together, or
 *   approve all shown after a review (BulkReplies).
 * - Ask Cue's comment triage (agent-job-comment-triage): "Reply with Ask Cue"
 *   opens the panel with the job filled in; it drafts and returns ONE list of
 *   replies to approve (Superhuman-style batch triage, nothing sent without a click).
 * Rejected: a modal per comment, sending by default, red for spam (red is kept
 * for abuse and real failures).
 */

function Row({ c, selected, onPick, tick }: { c: InboxComment; selected: boolean; onPick: () => void; tick?: { on: boolean; toggle: () => void } }) {
  return (
    <li className="flex items-start">
      {tick && (
        <input type="checkbox" className={`${CHECKBOX} ml-4 mt-4 shrink-0`} checked={tick.on} onChange={tick.toggle} aria-label={`Select the reply to ${c.author}`} data-testid="comment-tick" />
      )}
      <button type="button" onClick={onPick} aria-current={selected ? 'true' : undefined} data-testid="comment-row"
        className={`block min-w-0 flex-1 px-4 py-3 text-left ${selected ? 'bg-[#F6F7F8] shadow-[inset_3px_0_0_0_#000]' : 'hover:bg-[#FAFAFB]'} ${FOCUS_INSET}`}>
        <span className="flex items-center justify-between gap-2 text-[14px]">
          <span className="truncate font-medium">{c.author}</span>
          <span className="shrink-0 text-[#6B6F76]">{shortAgo(c.writtenAt)}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 block text-[15px]">{c.text}</span>
        <span className="mt-1 block truncate text-[13px] text-[#6B6F76]">{platformName(c.platform)} · {CATEGORY_LABEL[c.category]}{c.post ? ` · ${c.post.title}` : ''}</span>
      </button>
    </li>
  );
}

function Setup({ children }: { children: React.ReactNode }) {
  return <div data-testid="comments-setup" className="mt-10 max-w-[620px] space-y-4 rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">{children}</div>;
}

export function CommentsView() {
  const params = useSearchParams();
  const [filter, setFilter] = useState<InboxFilter>('todo');
  const [selectedId, setSelectedId] = useState<string | null>(params.get('c'));
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Bulk send: the ticked rows, and replies typed in the pane but not yet saved as the draft. */
  const [ticked, setTicked] = useState<string[]>([]);
  const [edited, setEdited] = useState<Record<string, string>>({});
  const engage = useEngageStatus();
  const { comments, setComments, counts, error, reload } = useComments(filter);
  const list = useMemo(() => comments ?? [], [comments]);
  const index = Math.max(0, list.findIndex((c) => c.id === selectedId));
  const current = list[index] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.isContentEditable) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' && list[index + 1]) { e.preventDefault(); setSelectedId(list[index + 1].id); }
      if (e.key === 'k' && index > 0) { e.preventDefault(); setSelectedId(list[index - 1].id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list, index]);

  const leave = (next: InboxComment) => {
    const at = list.findIndex((c) => c.id === next.id);
    const rest = list.filter((c) => c.id !== next.id);
    const n = nextIndex(at, list.length);
    setComments(rest);
    setSelectedId(n >= 0 ? rest[n].id : null);
    void reload();
  };
  // A new draft from the server replaces what was typed (the pane shows it too).
  const forget = (id: string) => setEdited((e) => { const { [id]: _drop, ...rest } = e; return rest; });
  const change = (next: InboxComment) => { forget(next.id); setComments(list.map((c) => (c.id === next.id ? next : c))); };
  const bulkDone = (sent: string[]) => {
    const rest = list.filter((c) => !sent.includes(c.id));
    setComments(rest);
    if (current && sent.includes(current.id)) setSelectedId(rest[0]?.id ?? null);
    void reload();
  };
  const flip = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  if (engage.error?.message && !engage.status) return <Setup><p>{engage.error.message}</p></Setup>;
  if (!engage.status) return <div className="mt-10"><RowsSkeleton label="Loading comments" rows={4} /></div>;
  const { platforms, accounts } = engage.status;
  const gate = inboxGate(platforms, accounts);
  const strip = <EngagePlatforms platforms={platforms} accounts={accounts} />;
  if (gate === 'soon') {
    return <Setup><p>{comingSoonLine('Answering comments', 'Comments on the posts you publish from Cue will collect here once it is on.')}</p>{strip}</Setup>;
  }
  const ready = platforms.filter((p) => engageState(p) === 'ready').map((p) => p.platform);
  if (gate === 'connect') {
    return <Setup>
      <ConnectPrompt message={`Connect an account on ${namesOf(ready)} to answer comments on what you publish from Cue.`} label="Connect an account" href="/dashboard/settings?s=publishing" />
      {strip}
    </Setup>;
  }
  const needsPermission = !accounts.some((a) => a.canEngage);

  return (
    <div className="mt-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Comments to show" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className={`max-w-full overflow-x-auto ${SEGMENTED}`}>
          {FILTERS.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={filter === f} onClick={() => { setFilter(f); setSelectedId(null); setTicked([]); }} className={`shrink-0 ${SEGMENT}`}>
              {FILTER_LABEL[f]}{counts && counts[f] > 0 && f !== 'done' ? <span className="ml-1.5 tabular-nums opacity-70">{counts[f]}</span> : null}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!needsPermission && <button type="button" onClick={() => openAskCue({ task: COMMENT_TRIAGE_TASK })} className={BTN_SECONDARY} data-testid="comments-ask-cue"><Sparkles size={15} aria-hidden />Reply with Ask Cue</button>}
          <button type="button" aria-expanded={settingsOpen || needsPermission} onClick={() => setSettingsOpen((v) => !v)} className={BTN_SECONDARY}><Settings2 size={15} aria-hidden />Autopilot and accounts</button>
        </div>
      </div>
      {strip}
      <SentimentPanel onOpenComment={(id) => { setFilter('questions'); setSelectedId(id); }} />
      {(settingsOpen || needsPermission) && <EngagerPanel status={engage.status} onAccounts={(accounts) => engage.setStatus({ ...engage.status!, accounts })} />}
      {error && !comments ? <p role="alert" className="text-[15px] text-[#C42A14]">{error} <button type="button" onClick={() => { void reload(); }} className={`underline ${FOCUS}`}>Try again</button></p>
        : !comments ? <RowsSkeleton label="Loading comments" rows={5} />
          : list.length === 0 ? <p data-testid="comments-empty" className="rounded-[20px] bg-[#F6F7F8] p-6 text-[15px]">{needsPermission ? 'Allow Cue to read comments above, and comments on the posts you publish from Cue will collect here.' : FILTER_EMPTY[filter]}</p>
            : (
              <>
              <BulkReplies list={list} selected={ticked} setSelected={setTicked} edited={edited} onFinished={bulkDone} />
              <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
                <ul aria-label={FILTER_LABEL[filter]} className={`self-start overflow-hidden ${LIST_CARD}`}>
                  {list.map((c) => <Row key={c.id} c={c} selected={current?.id === c.id} onPick={() => setSelectedId(c.id)} tick={sendable(c, edited) ? { on: ticked.includes(c.id), toggle: () => flip(c.id) } : undefined} />)}
                </ul>
                {current && <div className="lg:sticky lg:top-24 lg:self-start"><CommentPane c={current} onChange={change} onLeave={leave} onText={(id, text) => setEdited((e) => ({ ...e, [id]: text }))} /></div>}
              </div>
              </>
            )}
      <p className="text-[13px] text-[#6B6F76]">Comments on the posts you publish from Cue to YouTube, Instagram and Facebook, checked every 15 minutes. Press j and k to move. Commenters&apos; names and words are kept 30 days, and deleted when the account is disconnected.</p>
    </div>
  );
}
