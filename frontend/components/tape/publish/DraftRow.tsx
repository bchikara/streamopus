'use client';

import { useState } from 'react';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, INPUT } from '../ui';
import { PlatformMark } from './PlatformMark';
import { approveDraft, editDraft, rejectDraft, type Draft } from '@/lib/social/publisherApi';
import { draftTitle } from '@/lib/social/publisherWords';
import { formatInZone } from '@/lib/social/zoned';
import type { SocialPlatform } from '@/lib/social/socialApi';

/**
 * One draft in the Publisher's approval list, Linear's triage row: the
 * decision (Approve / Edit / Reject) sits on the row, with the reason in
 * plain words under it ("why this clip, why this time"), so a creator can
 * clear the list without opening anything. Edit opens the words in place
 * (Typefully's inline queue edit), never a modal. A decided row leaves the
 * list on the next refresh; a failure stays on the row in one red line.
 */

const words = (d: Draft): Array<{ key: string; label: string; max: number; long: boolean }> =>
  d.platform === 'youtube'
    ? [{ key: 'title', label: 'Title', max: 100, long: false }, { key: 'description', label: 'Description', max: 5000, long: true }]
    : [{ key: 'caption', label: 'Caption', max: 2200, long: true }];

function Editor({ draft, value, setValue }: { draft: Draft; value: Record<string, unknown>; setValue: (v: Record<string, unknown>) => void }) {
  return (
    <div className="mt-3 space-y-3">
      {words(draft).map((w) => {
        const text = typeof value[w.key] === 'string' ? (value[w.key] as string) : '';
        const id = `draft-${draft.id}-${w.key}`;
        return (
          <label key={w.key} htmlFor={id} className="block">
            <span className="flex justify-between text-[14px] font-medium">{w.label}<span className={text.length > w.max ? 'text-[#C42A14]' : 'text-[#6B6F76]'}>{text.length}/{w.max}</span></span>
            {w.long
              ? <textarea id={id} rows={3} value={text} onChange={(e) => setValue({ ...value, [w.key]: e.target.value })} className={`mt-1 ${INPUT}`} />
              : <input id={id} value={text} onChange={(e) => setValue({ ...value, [w.key]: e.target.value })} className={`mt-1 ${INPUT}`} />}
          </label>
        );
      })}
    </div>
  );
}

export function DraftRow({ draft, timeZone, canEdit, onChange }: { draft: Draft; timeZone: string | null; canEdit: boolean; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<Record<string, unknown>>(draft.fields);
  const [busy, setBusy] = useState<'' | 'approve' | 'save' | 'reject'>('');
  const [problem, setProblem] = useState('');
  const run = async (what: 'approve' | 'save' | 'reject') => {
    setBusy(what); setProblem('');
    const r = what === 'reject' ? await rejectDraft(draft.id) : what === 'save' ? await editDraft(draft.id, value) : await approveDraft(draft.id, editing ? value : undefined);
    setBusy('');
    if (!r.ok) { setProblem(r.message); return; }
    if (what === 'save') setEditing(false);
    onChange();
  };
  const when = draft.proposedAt ? formatInZone(new Date(draft.proposedAt).getTime(), timeZone ?? 'UTC') : 'No time yet';
  const pending = draft.status === 'pending';
  return (
    <li data-testid="draft-row" data-status={draft.status} className="px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <span className="flex min-w-0 flex-1 items-start gap-3">
          <PlatformMark platform={draft.platform as SocialPlatform} size={32} />
          <span className="min-w-0">
            <span className="block font-medium">{draftTitle(draft.platform, draft.fields, draft.clip.title)}</span>
            <span className="block text-[14px] text-[#4A4E55]">{draft.accountName} · {when} · from “{draft.clip.title}”</span>
            <span className="mt-1 flex flex-wrap gap-1.5">
              <span className={CHIP}>Score {Math.round(draft.clip.score)}</span>
              <span className={CHIP}>{draft.copyBy === 'ai' ? 'Words by AI' : 'Words by rules'}</span>
              {draft.edited && <span className={CHIP}>Edited</span>}
              {draft.status === 'approved' && <span className={CHIP}>Approved, making the clip file</span>}
            </span>
          </span>
        </span>
        {pending && canEdit && (
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => { void run('approve'); }} className={BTN_PRIMARY_SM} data-testid="draft-approve">
              {busy === 'approve' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />}{editing ? 'Approve with edits' : 'Approve'}
            </button>
            {editing
              ? <button type="button" disabled={Boolean(busy)} onClick={() => { void run('save'); }} className={BTN_SECONDARY}>{busy === 'save' && <Loader2 size={14} className="animate-spin" aria-hidden />}Save words</button>
              : <button type="button" disabled={Boolean(busy)} onClick={() => setEditing(true)} className={BTN_SECONDARY}><Pencil size={13} aria-hidden /> Edit</button>}
            <button type="button" disabled={Boolean(busy)} onClick={() => { if (editing) { setEditing(false); setValue(draft.fields); } else void run('reject'); }} className={BTN_SECONDARY} data-testid="draft-reject">
              <X size={14} aria-hidden />{editing ? 'Cancel' : 'Reject'}
            </button>
          </span>
        )}
      </div>
      <p className="mt-2 text-[14px] text-[#4A4E55]"><span className="font-medium text-black">Why this clip:</span> {draft.why.clip}</p>
      <p className="text-[14px] text-[#4A4E55]"><span className="font-medium text-black">Why this time:</span> {draft.why.time}</p>
      {editing && <Editor draft={draft} value={value} setValue={setValue} />}
      {draft.status === 'failed' && draft.error && <p className="mt-1 text-[14px] text-[#C42A14]">Did not go into the queue: {draft.error}</p>}
      {problem && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{problem}</p>}
    </li>
  );
}
