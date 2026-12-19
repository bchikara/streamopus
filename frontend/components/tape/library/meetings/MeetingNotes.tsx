'use client';

import { useEffect, useState } from 'react';
import { Check, CheckSquare, Copy, Download, ListChecks, RefreshCw, Sparkles } from 'lucide-react';
import { notesFileName, notesMarkdown, sourceLine, type MeetingNotes as Notes } from '@/lib/meeting/notes';
import { NotSetUp } from '../../states/NotSetUp';
import { RowsSkeleton } from '../../states/Skeleton';
import { LoadFailed } from '../../states/LoadFailed';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { BTN_SECONDARY, FOCUS } from '../../ui';
import { download } from '../transcriptText';
import { ActionList, AutoText, DecisionList, type Person } from './NotesItems';
import { MeetingShare } from './MeetingShare';
import { useMeetingNotes, type SaveState } from './useMeetingNotes';
import { MeetingExport } from './MeetingExport';
import { MeetingFollowUp } from './MeetingFollowUp';
import { useFollowUp } from './useFollowUp';
import { AgentActions } from './AgentActions';

/**
 * The meeting's notes, first on the page (Granola and Claude Meetings lead
 * with them, transcript below): Summary, Decisions, Action items with owners,
 * due dates and ticks. Written from the transcript by rules until AI is set up
 * (backend utils/meetingNotes.ts), so the page is useful without a key; the
 * AI button says calmly that it is not set up (TakeMetadata.tsx line). The
 * host edits in place with autosave; anyone who can read the meeting ticks.
 * Copy or download as Markdown; Share by link (MeetingShare.tsx). The host's
 * follow-up email and due-date reminders sit under the notes
 * (MeetingFollowUp.tsx, ReminderBell.tsx); anyone exports the action items
 * (MeetingExport.tsx). The agent's follow-up work (issues in Linear, a recap
 * in Slack, the email) is approved one by one in AgentActions.tsx.
 */

export interface MeetingNotesProps { meetingId: string; title: string; startedAt: string; people: Person[]; owner: boolean }

const CARD = 'rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-4';

function SaveNote({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state === 'idle') return null;
  if (state === 'failed') {
    return (
      <span role="status" className="text-[13px] text-[#4A4E55]">
        Not saved yet. <button type="button" onClick={onRetry} className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Try again</button>
      </span>
    );
  }
  return <span role="status" data-testid="meeting-notes-save" className="text-[13px] text-[#4A4E55]">{state === 'saving' ? 'Saving…' : 'Saved'}</span>;
}

function ExportButtons({ title, startedAt, people, notes }: { title: string; startedAt: string; people: Person[]; notes: Notes }) {
  const [copied, setCopied] = useState(false);
  const md = () => notesMarkdown(title, new Date(startedAt), people.map((p) => p.name), notes);
  const copy = async () => {
    try { await navigator.clipboard.writeText(md()); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <>
      <button type="button" onClick={() => void copy()} className={BTN_SECONDARY} data-testid="meeting-notes-copy">
        {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {copied ? 'Copied' : 'Copy Markdown'}
      </button>
      <button type="button" onClick={() => download(notesFileName(title), md(), 'text/markdown')} className={BTN_SECONDARY}>
        <Download size={15} aria-hidden /> .md
      </button>
    </>
  );
}

function WriteButtons({ aiAvailable, write }: { aiAvailable: boolean; write: (how: 'auto' | 'ai') => Promise<'ok' | 'not-set-up' | 'failed'> }) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<'auto' | 'ai' | null>(null);
  const [note, setNote] = useState('');
  const run = async (how: 'auto' | 'ai') => {
    const ok = await confirm({ title: 'Write the notes again?', body: 'Your edits to the summary, decisions and action items are replaced. Ticks on items that are still there are kept.', confirmLabel: 'Write again' });
    if (!ok) return;
    setBusy(how); setNote('');
    const r = await write(how);
    setBusy(null);
    if (r === 'not-set-up') setNote('not-set-up'); else if (r === 'failed') setNote('That did not go through. Your notes are unchanged.');
  };
  return (
    <>
      {dialog}
      <button type="button" onClick={() => void run('auto')} disabled={busy !== null} className={BTN_SECONDARY} data-testid="meeting-notes-rewrite">
        <RefreshCw size={15} aria-hidden /> {busy === 'auto' ? 'Writing…' : 'Rewrite from transcript'}
      </button>
      <button type="button" onClick={() => void run('ai')} disabled={busy !== null || !aiAvailable} className={BTN_SECONDARY} data-testid="meeting-notes-ai">
        <Sparkles size={15} aria-hidden /> {busy === 'ai' ? 'Writing…' : 'Write with AI'}
      </button>
      {note && note !== 'not-set-up' && <p role="status" className="w-full text-[13px] text-[#4A4E55]">{note}</p>}
    </>
  );
}

export function MeetingNotes({ meetingId, title, startedAt, people, owner }: MeetingNotesProps) {
  const q = useMeetingNotes(meetingId);
  const f = useFollowUp(meetingId, owner);
  const { refreshReminders } = f;
  const hasReminders = Boolean(f.data?.reminders.length);
  useEffect(() => {
    if (owner && hasReminders && q.state === 'saved') void refreshReminders();
  }, [owner, hasReminders, q.state, refreshReminders]);
  if (q.error && !q.data) return <LoadFailed error={q.error} what="the notes" onRetry={q.retry} />;
  if (!q.data) return <RowsSkeleton label="Loading the notes" rows={3} />;
  const { notes, saved, canEdit, canTick, aiAvailable, aiOff } = q.data;
  const edit = (patch: Partial<Pick<Notes, 'summary' | 'decisions' | 'actions'>>) => q.edit({ summary: notes.summary, decisions: notes.decisions, actions: notes.actions, ...patch });
  return (
    <section aria-label="Meeting notes" data-testid="meeting-notes">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-tape-display text-[24px] font-medium">Notes</h2>
          <p className="text-[13px] text-[#4A4E55]" data-testid="meeting-notes-source">{sourceLine(notes, saved)} <SaveNote state={q.state} onRetry={q.retrySave} /></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportButtons title={title} startedAt={startedAt} people={people} notes={notes} />
          <MeetingExport meetingId={meetingId} title={title} items={notes.actions} />
          {owner && <MeetingShare meetingId={meetingId} />}
        </div>
      </div>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <WriteButtons aiAvailable={aiAvailable} write={q.write} />
          {aiOff && <span className="text-[13px] text-[#4A4E55]" data-testid="meeting-notes-ai-policy">AI writing is off for meetings in this workspace. These notes are read from the transcript by Cue&apos;s own rules.</span>}
          {!aiAvailable && !aiOff && <NotSetUp inline testId="meeting-notes-ai-off" what="AI writing" fallback="These notes are read from the transcript by Cue's own rules." />}
        </div>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className={CARD} data-testid="meeting-notes-summary">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold"><Sparkles size={16} aria-hidden /> Summary</h3>
          <div className="mt-2">
            {canEdit
              ? <AutoText value={notes.summary} label="Summary" placeholder="Nothing to summarise yet. Write one here." onChange={(summary) => edit({ summary })} className="text-[15px] leading-relaxed" />
              : <p className="text-[15px] leading-relaxed">{notes.summary || 'Nothing to summarise yet.'}</p>}
          </div>
        </div>
        <div className={CARD} data-testid="meeting-notes-decisions">
          <h3 className="mb-2 flex items-center gap-2 text-[16px] font-semibold"><CheckSquare size={16} aria-hidden /> Decisions</h3>
          <DecisionList meetingId={meetingId} items={notes.decisions} canEdit={canEdit} onChange={(decisions) => edit({ decisions })} />
        </div>
        <div className={`${CARD} md:col-span-2`} data-testid="meeting-notes-actions">
          <h3 className="mb-1 flex items-center gap-2 text-[16px] font-semibold"><ListChecks size={16} aria-hidden /> Action items</h3>
          <ActionList meetingId={meetingId} items={notes.actions} people={people} canEdit={canEdit}
            onChange={(actions) => edit({ actions })} onTick={canTick ? (id, done) => void q.tick(id, done) : undefined}
            remind={owner && f.data ? { list: f.data.reminders, onRemind: f.remind } : undefined} />
        </div>
      </div>
      <div className="mt-3"><AgentActions meetingId={meetingId} /></div>
      {owner && <div className="mt-3"><MeetingFollowUp meetingId={meetingId} f={f} /></div>}
    </section>
  );
}
