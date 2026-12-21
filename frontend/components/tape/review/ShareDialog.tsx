'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { changeShare, isFailure, listShares, makeShare, revokeShare, type StreamRef } from '@/lib/review/api';
import type { ShareAccess, ShareLinkView } from '@/lib/review/types';
import { BTN_PRIMARY_SM, CHECKBOX, FOCUS, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { LinkPassword, PASS_MIN, PasswordField } from './LinkPassword';
import { LinkActivity } from './LinkActivity';
import { LinkVersions, type VersionChoice } from './LinkVersions';

/**
 * Share for review (Frame.io's review link, Loom's "anyone with the link"):
 * the owner makes a link to a take or a finished export, chooses "Can
 * comment" or "Can view", and an optional expiry; every link stays listed
 * with Copy, its access, and Turn off (revoke, at once). Whoever opens it
 * needs no account: they type a name to comment. An optional password
 * (Frame.io's passphrase, Vimeo's private link) is set here or later per link.
 * "Show newer versions on this link" follows Frame.io's per-link "show all
 * versions" switch: off by default, so a reviewer sees only the export the
 * owner chose; on, later exports of the edit appear on the same link. Off,
 * the owner can still add a chosen later export per link ("Add to this link",
 * LinkVersions.tsx, Vimeo's "add a version").
 */

export interface ShareChoice { kind: 'take' | 'export'; id: string; label: string }

const EXPIRY: Array<{ days: number | null; label: string }> = [{ days: null, label: 'Never' }, { days: 1, label: '1 day' }, { days: 7, label: '7 days' }, { days: 30, label: '30 days' }];

const until = (iso: string | null) => (iso ? `until ${new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'no end date');

function LinkRow({ s, onChanged, versions = [] }: { s: ShareLinkView; onChanged: () => void; versions?: VersionChoice[] }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState('');
  const copy = async () => {
    if (!s.url) return;
    try { await navigator.clipboard.writeText(s.url); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { setProblem('Copy did not work here. Select the link and copy it.'); }
  };
  const act = async (p: Promise<unknown>) => { const r = await p; if (isFailure(r)) setProblem(r.error); else onChanged(); };
  const off = s.state !== 'open';
  return (
    <li data-testid="share-link" data-state={s.state} className="space-y-2 p-3">
      <div className="flex items-center gap-2 text-[13px]">
        <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
        {s.stack && <span className="shrink-0 rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] font-medium" title="Shows the newest export; older ones can be picked on the page">Newest version</span>}
        <span className="shrink-0 text-[#6B6F76]">{off ? (s.state === 'revoked' ? 'Turned off' : 'Expired') : `${s.access === 'comment' ? 'Can comment' : 'Can view'}, ${until(s.expiresAt)}`}</span>
      </div>
      {!off && s.url && (
        <div className="flex items-center gap-2">
          <input readOnly value={s.url} aria-label="Review link" data-testid="share-url" onFocus={(e) => e.currentTarget.select()} className={`${INPUT} py-1.5 text-[13px]`} />
          <button type="button" onClick={() => void copy()} data-testid="share-copy" className={`inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}>{copied ? <><Check size={13} aria-hidden /> Copied</> : <><Copy size={13} aria-hidden /> Copy link</>}</button>
        </div>
      )}
      {!off && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <button type="button" onClick={() => void act(changeShare(s.id, { access: s.access === 'comment' ? 'view' : 'comment' }))} className={`rounded-full px-2 py-1 ring-1 ring-[#E3E5E8] hover:ring-black ${FOCUS}`}>{s.access === 'comment' ? 'Make view only' : 'Allow comments'}</button>
          <label className="inline-flex items-center gap-1.5"><input type="checkbox" className={CHECKBOX} checked={s.allowDownload} data-testid="share-download" onChange={(e) => void act(changeShare(s.id, { allowDownload: e.target.checked }))} title="Off: no Download button. People can still play the video, and a determined viewer can record it." /> Allow download</label>
          <span className="text-[#6B6F76]">Opened {s.opens} {s.opens === 1 ? 'time' : 'times'}</span>
          <button type="button" data-testid="share-revoke" onClick={() => void act(revokeShare(s.id))} className={`ml-auto rounded-full px-2 py-1 font-medium text-[#C42A14] hover:bg-[#FFF1EE] ${FOCUS}`}>Turn off</button>
        </div>
      )}
      {!off && <LinkPassword s={s} onChanged={onChanged} />}
      {!off && <LinkVersions s={s} choices={versions} onChanged={onChanged} />}
      <LinkActivity id={s.id} />
      {problem && <p role="status" className="text-[12px] text-[#C42A14]">{problem}</p>}
    </li>
  );
}

function NewLink({ choices, onMade }: { choices: ShareChoice[]; onMade: () => void }) {
  const [pick, setPick] = useState(0);
  const [access, setAccess] = useState<ShareAccess>('comment');
  const [days, setDays] = useState<number | null>(null);
  const [password, setPassword] = useState('');
  const [download, setDownload] = useState(false);
  const [stack, setStack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const choice = choices[pick];
  const make = async () => {
    if (!choice) return;
    if (password && password.length < PASS_MIN) { setProblem(`Use at least ${PASS_MIN} characters for the password, or leave it empty.`); return; }
    setBusy(true);
    const r = await makeShare(choice.kind, choice.id, access, days, { password, allowDownload: download, stack: choice.kind === 'export' && stack });
    setBusy(false);
    if (isFailure(r)) setProblem(r.error); else { setProblem(''); setPassword(''); onMade(); }
  };
  if (!choice) return <p className="text-[14px] text-[#4A4E55]">Export the edit first: reviewers watch a finished video. The link appears here once it is ready.</p>;
  return (
    <div className="space-y-3">
      {choices.length > 1 && (
        <label className="block text-[13px] font-medium">What to share
          <select value={pick} onChange={(e) => setPick(Number(e.target.value))} data-testid="share-target" className={`${INPUT} mt-1 py-2 text-[14px]`}>
            {choices.map((c, i) => <option key={c.id} value={i}>{c.label}</option>)}
          </select>
        </label>
      )}
      <div role="radiogroup" aria-label="People with the link" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={access === 'comment'} onClick={() => setAccess('comment')} className={SEGMENT}>Can comment</button>
        <button type="button" role="radio" aria-checked={access === 'view'} onClick={() => setAccess('view')} className={SEGMENT}>Can view</button>
      </div>
      {/* Label above the field, like "What to share" and Password (Frame.io's share panel stacks every setting the same way). */}
      <label className="block text-[13px] font-medium">Link works for
        <select value={days ?? ''} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : null)} data-testid="share-expiry" className={`${INPUT} mt-1 py-2 text-[14px]`}>
          {EXPIRY.map((x) => <option key={x.label} value={x.days ?? ''}>{x.label === 'Never' ? 'Until I turn it off' : x.label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-[13px] font-medium"><input type="checkbox" className={CHECKBOX} checked={download} onChange={(e) => setDownload(e.target.checked)} data-testid="share-new-download" /> Allow download <span className="font-normal text-[#6B6F76]">(off: no Download button. People can still play the video, and a determined viewer can record it.)</span></label>
      {choice.kind === 'export' && <label className="flex items-center gap-2 text-[13px] font-medium"><input type="checkbox" className={CHECKBOX} checked={stack} onChange={(e) => setStack(e.target.checked)} data-testid="share-new-stack" /> Show newer versions on this link <span className="font-normal text-[#6B6F76]">(off: only this export and any you add later)</span></label>}
      <label className="block text-[13px] font-medium">Password <span className="font-normal text-[#6B6F76]">(optional)</span>
        <div className="mt-1"><PasswordField value={password} onChange={setPassword} testId="share-new-password" /></div>
      </label>
      <button type="button" data-testid="share-make" onClick={() => void make()} disabled={busy} className={BTN_PRIMARY_SM}><Link2 size={14} aria-hidden /> {busy ? 'Making…' : 'Make link'}</button>
      {problem && <p role="status" className="text-[13px] text-[#C42A14]">{problem}</p>}
    </div>
  );
}

export function ShareDialog({ open, onClose, stream, choices }: { open: boolean; onClose: () => void; stream: StreamRef; choices: ShareChoice[] }) {
  const [links, setLinks] = useState<ShareLinkView[] | null>(null);
  const [problem, setProblem] = useState('');
  const key = 'take' in stream ? stream.take : stream.edit;
  const kind = 'take' in stream ? 'take' : 'edit';
  const load = useCallback(async () => {
    const r = await listShares(kind === 'take' ? { take: key } : { edit: key });
    if (isFailure(r)) setProblem(r.error); else { setLinks(r); setProblem(''); }
  }, [key, kind]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  const live = (links ?? []).filter((s) => s.state === 'open');
  const ended = (links ?? []).filter((s) => s.state !== 'open').slice(0, 5);
  const exportChoices = choices.filter((c) => c.kind === 'export').map((c) => ({ id: c.id, label: c.label }));
  return (
    <Modal open={open} onClose={onClose} title="Share for review" description="Anyone with the link can watch. With “Can comment” they leave notes at a moment, typing just their name.">
      <div className="space-y-5" data-testid="share-dialog">
        <NewLink choices={choices} onMade={() => void load()} />
        {problem && <p role="status" className="text-[13px] text-[#C42A14]">{problem}</p>}
        {links === null && !problem && <p className="text-[13px] text-[#6B6F76]">Loading links…</p>}
        {live.length > 0 && <div><h3 className="mb-2 text-[13px] font-semibold">Links</h3><ul className={LIST_CARD}>{live.map((s) => <LinkRow key={s.id} s={s} versions={exportChoices} onChanged={() => void load()} />)}</ul></div>}
        {ended.length > 0 && <div><h3 className="mb-2 text-[13px] font-semibold text-[#6B6F76]">No longer working</h3><ul className={LIST_CARD}>{ended.map((s) => <LinkRow key={s.id} s={s} onChanged={() => void load()} />)}</ul></div>}
      </div>
    </Modal>
  );
}
