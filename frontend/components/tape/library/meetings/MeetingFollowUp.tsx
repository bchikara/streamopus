'use client';

import { useState } from 'react';
import { Check, Copy, Mail, RefreshCw, Send, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import {
  sendBlocker, sendLabel, sendSummary, sentLine, toggleRecipient, type FollowUpDraft, type Recipient,
} from '@/lib/meeting/followUp';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { NotSetUp } from '../../states/NotSetUp';
import { RowsSkeleton } from '../../states/Skeleton';
import { LoadFailed } from '../../states/LoadFailed';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT } from '../../ui';
import type { DraftSave, useFollowUp } from './useFollowUp';

/**
 * The follow-up email, under the notes (Granola and Fathom pattern: the
 * recap is drafted from the notes the moment the meeting ends, opens in place
 * as plain editable text, and leaves only when the host presses Send; Fathom's
 * attendee checklist picks who gets it). No modal: it is the next step on the
 * same page. The draft autosaves; Send names how many people it goes to, and
 * the resolved state says who got it and who did not, in one calm line.
 * Guests who joined by link have no mailbox and show why they cannot be ticked.
 */

type FollowUp = ReturnType<typeof useFollowUp>;

function SaveLine({ save, onRetry }: { save: DraftSave; onRetry: () => void }) {
  if (save === 'idle') return null;
  if (save === 'failed') {
    return <span role="status" className="text-[13px] text-[#4A4E55]">Draft not saved. <button type="button" onClick={onRetry} className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Try again</button></span>;
  }
  return <span role="status" className="text-[13px] text-[#4A4E55]">{save === 'saving' ? 'Saving draft…' : 'Draft saved'}</span>;
}

function Recipients({ list, to, onToggle }: { list: Recipient[]; to: string[]; onToggle: (id: string) => void }) {
  if (!list.length) return <p className="text-[14px] text-[#6B6F76]">Nobody else spoke in this meeting, so there is nobody to send it to.</p>;
  return (
    <div role="group" aria-label="Send to" className="flex flex-wrap gap-2" data-testid="follow-up-recipients">
      {list.map((r) => {
        const on = to.includes(r.userId);
        return (
          <button key={r.userId} type="button" aria-pressed={on} disabled={!r.canEmail} onClick={() => onToggle(r.userId)}
            title={r.why} aria-label={r.canEmail ? r.name : `${r.name}: ${r.why ?? 'cannot be emailed'}`}
            className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-3 py-1 text-[14px] ${on ? 'border-black bg-black text-white' : 'border-[#C9CDD2] bg-white text-black hover:border-black'} disabled:cursor-not-allowed disabled:border-dashed disabled:text-[#6B6F76] ${FOCUS}`}>
            {on && <Check size={13} aria-hidden />}{r.name}{!r.canEmail && <span className="text-[12px]">(no email)</span>}
          </button>
        );
      })}
    </div>
  );
}

function CopyDraft({ meetingId, kind, label }: { meetingId: string; kind: 'decisions' | 'agenda'; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const run = async () => {
    const r = await api.post<unknown>(`/api/meetings/${meetingId}/follow-up/draft`, { kind, with: 'auto' });
    const d = (r as unknown as { draft?: { body: string } }).draft;
    try {
      if (!r.success || !d) throw new Error('no draft');
      await navigator.clipboard.writeText(d.body);
      setState('copied');
    } catch { setState('failed'); }
    window.setTimeout(() => setState('idle'), 2000);
  };
  return (
    <button type="button" onClick={() => void run()} className={BTN_SECONDARY}>
      {state === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : label}
    </button>
  );
}

function Editor({ f, d, meetingId }: { f: FollowUp; d: FollowUpDraft; meetingId: string }) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<'auto' | 'ai' | 'send' | null>(null);
  const [line, setLine] = useState('');
  const data = f.data;
  if (!data) return null;
  const blocker = sendBlocker(d);
  const rewrite = async (how: 'auto' | 'ai') => {
    const ok = await confirm({ title: 'Start the email over?', body: 'Your changes to the subject and message are replaced by a new draft from the notes. Who it goes to stays.', confirmLabel: 'Start over' });
    if (!ok) return;
    setBusy(how); setLine('');
    const r = await f.rewrite(how);
    setBusy(null);
    if (r === 'failed') setLine('That did not go through. Your draft is unchanged.');
  };
  const send = async () => {
    setBusy('send'); setLine('');
    const r = await f.send();
    setBusy(null);
    setLine('error' in r ? r.error : sendSummary(r.results));
  };
  return (
    <div className="mt-3 space-y-3">
      {dialog}
      <div>
        <p className="mb-1.5 text-[13px] font-semibold">To</p>
        <Recipients list={data.recipients} to={d.to} onToggle={(id) => f.edit({ ...d, to: toggleRecipient(d.to, id) })} />
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-semibold">Subject</span>
        <input value={d.subject} maxLength={150} onChange={(e) => f.edit({ ...d, subject: e.target.value })} className={INPUT} data-testid="follow-up-subject" />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-semibold">Message</span>
        <textarea value={d.body} rows={14} onChange={(e) => f.edit({ ...d, body: e.target.value })} className={`${INPUT} min-h-[240px] font-[inherit] leading-relaxed`} data-testid="follow-up-body" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void rewrite('auto')} disabled={busy !== null} className={BTN_SECONDARY}><RefreshCw size={15} aria-hidden /> {busy === 'auto' ? 'Writing…' : 'Start over from the notes'}</button>
        <button type="button" onClick={() => void rewrite('ai')} disabled={busy !== null || !data.aiAvailable} className={BTN_SECONDARY}><Sparkles size={15} aria-hidden /> {busy === 'ai' ? 'Writing…' : 'Write with AI'}</button>
        {!data.aiAvailable && <NotSetUp inline what="AI writing" fallback="The draft is written from the notes." />}
        <div className="ml-auto flex items-center gap-3">
          <SaveLine save={f.save} onRetry={() => void f.retrySave()} />
          <button type="button" onClick={() => void send()} disabled={busy !== null || blocker !== null} title={blocker ?? undefined} className={BTN_PRIMARY} data-testid="follow-up-send">
            <Send size={16} aria-hidden /> {busy === 'send' ? 'Sending…' : sendLabel(d.to.length)}
          </button>
        </div>
      </div>
      {blocker && d.to.length === 0 && <p className="text-[13px] text-[#4A4E55]">{blocker} to send it.</p>}
      {line && <p role="status" aria-live="polite" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[14px]" data-testid="follow-up-result">{line}</p>}
      <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E5E8] pt-3">
        <span className="text-[13px] text-[#4A4E55]">More from the notes:</span>
        <CopyDraft meetingId={meetingId} kind="decisions" label="Copy decision log" />
        <CopyDraft meetingId={meetingId} kind="agenda" label="Copy next agenda" />
      </div>
    </div>
  );
}

export function MeetingFollowUp({ meetingId, f }: { meetingId: string; f: FollowUp }) {
  const [open, setOpen] = useState(false);
  if (f.error && !f.data) return <LoadFailed error={f.error} what="the follow-up" onRetry={f.retry} />;
  if (!f.data || !f.draft) return <RowsSkeleton label="Loading the follow-up" rows={2} />;
  return (
    <section aria-label="Follow-up email" data-testid="meeting-follow-up" className="rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[16px] font-semibold"><Mail size={16} aria-hidden /> Follow-up email</h3>
          <p className="text-[13px] text-[#4A4E55]" data-testid="follow-up-status">{sentLine(f.data.followUp)}</p>
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={BTN_SECONDARY} data-testid="follow-up-open">
          {open ? 'Hide draft' : f.data.followUp?.sentAt ? 'Open the email' : 'Review the draft'}
        </button>
      </div>
      {open && <Editor f={f} d={f.draft} meetingId={meetingId} />}
    </section>
  );
}
