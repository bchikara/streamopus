'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { Switch } from '../settings/parts';
import { PlatformMark } from './PlatformMark';
import { savePublisher, savePublisherAccount, type Publisher, type PublisherAccount } from '@/lib/social/publisherApi';
import { hhmm, MODE_LABEL, noAccountsLine, toMinute, type PublisherMode } from '@/lib/social/publisherWords';
import type { SocialPlatform } from '@/lib/social/socialApi';

/**
 * Publisher settings. Opus Clip's auto-post pattern: autopilot is opted into
 * per connected account, never globally, and each account carries its own
 * guardrails (the score it approves at, posts a day and a week). Quiet hours
 * and the drafting score bar are the workspace's. A platform without an
 * adapter is listed as not available yet, never offered. With no account
 * connected, the line follows the platforms' availability (noAccountsLine):
 * Connect when one can be connected here, Coming soon when none can yet.
 */

const MODES: PublisherMode[] = ['off', 'drafts', 'auto'];

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-[14px]">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value) || 0))))} className={`w-[84px] ${INPUT}`} />
    </label>
  );
}

function AccountSettings({ acc, onChange }: { acc: PublisherAccount; onChange: (a: PublisherAccount) => void }) {
  const autoBlocked = !acc.canAuto ? 'Only someone who may publish with this account can turn on autopilot.' : acc.platformState !== 'ready' ? 'Publishing to this platform is coming soon to Cue.' : '';
  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-3"><PlatformMark platform={acc.platform as SocialPlatform} size={28} /><span className="font-medium">{acc.name}</span></span>
        <div role="radiogroup" aria-label={`Publisher for ${acc.name}`} className={`inline-flex ${SEGMENTED}`}>
          {MODES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={acc.mode === m} disabled={m === 'auto' && Boolean(autoBlocked) && acc.mode !== 'auto'} onClick={() => onChange({ ...acc, mode: m })} className={SEGMENT}>{MODE_LABEL[m]}</button>
          ))}
        </div>
      </div>
      {autoBlocked && acc.mode !== 'auto' && <p className="text-[13px] text-[#6B6F76]">Autopilot: {autoBlocked}</p>}
      {acc.mode !== 'off' && (
        <div className="flex flex-wrap items-center gap-4">
          <NumberField label="Posts a day" value={acc.dailyCap} min={0} max={20} onChange={(n) => onChange({ ...acc, dailyCap: n })} />
          <NumberField label="Posts a week" value={acc.weeklyCap} min={0} max={100} onChange={(n) => onChange({ ...acc, weeklyCap: n })} />
          {acc.mode === 'auto' && <NumberField label="Approve by itself from score" value={acc.autoThreshold} min={0} max={100} onChange={(n) => onChange({ ...acc, autoThreshold: n })} />}
        </div>
      )}
      {acc.mode === 'auto' && <p className="text-[14px] font-medium" data-testid="publisher-autopilot-warning">Autopilot posts to {acc.name} without asking you first.</p>}
      {acc.mode === 'auto' && <p className="text-[13px] text-[#4A4E55]">Clips at or above this score go into the queue without you. Pause all stops them at any time.{acc.platform === 'tiktok' ? ' TikTok posts go to your TikTok inbox to finish in the app.' : ''}</p>}
      {acc.platform === 'youtube' && acc.mode !== 'off' && (
        <label className="flex items-center gap-2 text-[14px]">
          <input type="checkbox" checked={acc.madeForKids} onChange={(e) => onChange({ ...acc, madeForKids: e.target.checked })} className="h-4 w-4 accent-black" />
          These videos are made for kids (YouTube asks for every upload)
        </label>
      )}
    </li>
  );
}

function changedAccounts(before: PublisherAccount[], after: PublisherAccount[]): PublisherAccount[] {
  return after.filter((a) => {
    const b = before.find((x) => x.accountId === a.accountId);
    return !b || b.mode !== a.mode || b.dailyCap !== a.dailyCap || b.weeklyCap !== a.weeklyCap || b.autoThreshold !== a.autoThreshold || b.madeForKids !== a.madeForKids;
  });
}

export function PublisherSettingsDialog({ publisher, open, onClose, onSaved }: { publisher: Publisher; open: boolean; onClose: () => void; onSaved: (p: Publisher) => void }) {
  const [threshold, setThreshold] = useState(publisher.draftThreshold);
  const [quiet, setQuiet] = useState(publisher.quietHours);
  const [accounts, setAccounts] = useState(publisher.accounts);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const empty = noAccountsLine(publisher.platforms);

  const save = async () => {
    setBusy(true); setProblem('');
    let last: Publisher | null = null;
    const r = await savePublisher({ draftThreshold: threshold, quietHours: quiet });
    if (!r.ok) { setBusy(false); setProblem(r.message); return; }
    last = r.value;
    for (const a of changedAccounts(publisher.accounts, accounts)) {
      // The warning is shown on the row as soon as Autopilot is picked; saving with it on is the opt-in.
      const s = await savePublisherAccount(a.accountId, { mode: a.mode, dailyCap: a.dailyCap, weeklyCap: a.weeklyCap, autoThreshold: a.autoThreshold, madeForKids: a.madeForKids, ...(a.mode === 'auto' ? { acknowledge: true } : {}) });
      if (!s.ok) { setBusy(false); setProblem(`${a.name}: ${s.message}`); onSaved(last); return; }
      last = s.value;
    }
    setBusy(false);
    onSaved(last);
    onClose();
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {problem && <p role="alert" className="mr-auto text-[14px] text-[#C42A14]">{problem}</p>}
      <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
      <button type="button" disabled={busy} onClick={() => { void save(); }} className={BTN_PRIMARY} data-testid="publisher-settings-save">{busy && <Loader2 size={16} className="animate-spin" aria-hidden />}Save</button>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title="Publisher settings" description="Which clips get drafted, when they may go, and which accounts post by themselves." maxWidth="max-w-2xl" footer={footer}>
      <div className="space-y-5">
        <NumberField label="Draft clips scoring at least" value={threshold} min={0} max={100} onChange={setThreshold} />
        <div className="flex flex-wrap items-center gap-3">
          <Switch label="Quiet hours" on={quiet.on} onChange={(on) => setQuiet({ ...quiet, on })} />
          <span className="text-[14px] font-medium">Quiet hours</span>
          {quiet.on && (
            <>
              <input type="time" aria-label="Quiet from" value={hhmm(quiet.startMinute)} onChange={(e) => { const m = toMinute(e.target.value); if (m !== null) setQuiet({ ...quiet, startMinute: m }); }} className={`w-[130px] ${INPUT}`} />
              <span className="text-[14px]">to</span>
              <input type="time" aria-label="Quiet until" value={hhmm(quiet.endMinute)} onChange={(e) => { const m = toMinute(e.target.value); if (m !== null) setQuiet({ ...quiet, endMinute: m }); }} className={`w-[130px] ${INPUT}`} />
              <span className="text-[13px] text-[#6B6F76]">{publisher.timeZone ? publisher.timeZone.replace(/_/g, ' ') : 'in the posting times zone'}</span>
            </>
          )}
        </div>
        {accounts.length
          ? <ul className={LIST_CARD} aria-label="Accounts">{accounts.map((a) => <AccountSettings key={a.accountId} acc={a} onChange={(n) => setAccounts((all) => all.map((x) => (x.accountId === n.accountId ? n : x)))} />)}</ul>
          : <p className="rounded-[14px] bg-[#F6F7F8] p-3 text-[14px]" data-testid={`publisher-no-accounts-${empty.kind}`}>{empty.text}</p>}
        {publisher.unavailable.length > 0 && <p className="text-[13px] text-[#6B6F76]">Not available yet: {publisher.unavailable.map((u) => u.name).join(', ')}.</p>}
      </div>
    </Modal>
  );
}
