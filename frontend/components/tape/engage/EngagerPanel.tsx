'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { Switch } from '../settings/parts';
import { checkNow, getLog, setAutopilot, type EngageAccount, type EngageStatus, type LogRow } from '@/lib/engage/engageApi';
import { autopilotLine, shortAgo } from '@/lib/engage/inbox';
import { connect, isSocialPlatform } from '@/lib/social/socialApi';
import { ENGAGE_CAPABLE, platformName } from '@/lib/engage/platforms';

/**
 * Engager settings, per connected account (Metricool's and Sprout's
 * per-profile inbox settings): whether Cue may read and answer comments,
 * autopilot for thank-yous (off until turned on, a daily limit beside it),
 * when it last checked, and the log of what was sent. Every comment platform
 * (YouTube, Instagram, Facebook) lists its accounts here; where each platform
 * stands is the strip above (EngagePlatforms). Nothing is faked.
 */

const CAPS = [5, 10, 20, 50];

function AccountRow({ a, onSaved }: { a: EngageAccount; onSaved: (accounts: EngageAccount[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  // Approve first (ux-ai-trust): turning autopilot on shows its one-line warning and asks once more.
  const [confirming, setConfirming] = useState(false);
  const save = async (patch: { on?: boolean; dailyCap?: number; acknowledge?: boolean }) => {
    setConfirming(false);
    setBusy(true); setNote('');
    const r = await setAutopilot(a.id, patch);
    setBusy(false);
    if (r.ok) onSaved(r.value); else setNote(r.message);
  };
  const allow = async () => {
    if (!isSocialPlatform(a.platform)) return;
    setBusy(true);
    const r = await connect(a.platform, ['publish', 'engage']);
    if (r.ok) { window.location.assign(r.value); return; }
    setBusy(false); setNote(r.message);
  };
  const check = async () => {
    setBusy(true); setNote('');
    const r = await checkNow(a.id);
    setBusy(false);
    setNote(!r.ok ? r.message : !r.value.checked ? 'Checked less than a minute ago.' : r.value.added ? `${r.value.added} new comment${r.value.added === 1 ? '' : 's'}.` : 'Nothing new.');
  };
  return (
    <li data-testid="engage-account" className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{a.name} <span className="font-normal text-[#6B6F76]">{platformName(a.platform)}</span></p>
          <p className="text-[14px] text-[#4A4E55]">
            {!a.canEngage ? 'Cue can publish here but not read comments yet.' : a.lastError || (a.lastPolledAt ? `Checked ${shortAgo(a.lastPolledAt)} ago.` : 'First check within a few minutes.')}
          </p>
        </div>
        {a.canEngage
          ? <button type="button" disabled={busy} onClick={() => { void check(); }} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Check now</button>
          : <button type="button" disabled={busy} onClick={() => { void allow(); }} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Allow reading comments</button>}
      </div>
      {a.canEngage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#F6F7F8] px-4 py-3">
          <div className="min-w-0 max-w-[460px]">
            <p className="text-[15px] font-medium">Autopilot</p>
            <p className="text-[14px] text-[#4A4E55]">{autopilotLine(a.autopilot)} Never questions, complaints or anything sensitive.</p>
          </div>
          <div className="flex items-center gap-3">
            {a.autopilot.on && (
              <label className="flex items-center gap-2 text-[14px]">Per day
                <select value={a.autopilot.dailyCap} disabled={busy} onChange={(e) => { void save({ dailyCap: Number(e.target.value) }); }} className={`rounded-full border-[1.5px] border-black bg-white px-2 py-1 ${FOCUS}`}>
                  {[...new Set([...CAPS, a.autopilot.dailyCap])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
            <Switch label={`Autopilot for ${a.name}`} on={a.autopilot.on} onChange={(v) => { if (v) setConfirming(true); else void save({ on: false }); }} />
          </div>
          {confirming && (
            <div className="flex w-full flex-wrap items-center gap-3" data-testid="engage-autopilot-warning">
              <p className="text-[14px] font-medium">Autopilot replies to comments on this account without asking you first.</p>
              <button type="button" disabled={busy} onClick={() => { void save({ on: true, acknowledge: true }); }} className={BTN_SECONDARY}>Turn on</button>
              <button type="button" onClick={() => setConfirming(false)} className={BTN_SECONDARY}>Keep asking me</button>
            </div>
          )}
        </div>
      )}
      {note && <p role="status" className="text-[14px] text-[#4A4E55]">{note}</p>}
    </li>
  );
}

function SentLog() {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [problem, setProblem] = useState('');
  const load = async () => { const r = await getLog(); if (r.ok) setRows(r.value); else setProblem(r.message); };
  return (
    <details className="group" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !rows) void load(); }}>
      <summary className={`cursor-pointer text-[14px] font-medium underline ${FOCUS}`}>What was sent</summary>
      {problem && <p className="mt-2 text-[14px] text-[#C42A14]">{problem}</p>}
      {rows && (rows.length === 0
        ? <p className="mt-2 text-[14px] text-[#4A4E55]">Nothing sent yet.</p>
        : <ul className="mt-2 divide-y divide-[#E3E5E8] text-[14px]">{rows.map((r) => (
            <li key={r.id} className="py-2">
              <span className="text-[#6B6F76]">{new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {r.mode === 'autopilot' ? 'Autopilot' : 'You'} · {r.action === 'hide' ? (r.platform === 'youtube' ? 'held for review' : `hidden on ${platformName(r.platform)}`) : 'reply'}{r.outcome === 'failed' ? ' · not sent' : ''}</span>
              {r.text && <span className="block">{r.text}</span>}
              {r.error && <span className="block text-[#C42A14]">{r.error}</span>}
            </li>
          ))}</ul>)}
    </details>
  );
}

export function EngagerPanel({ status, onAccounts }: { status: EngageStatus; onAccounts: (a: EngageAccount[]) => void }) {
  // Every account on a platform with a comment adapter (YouTube, Instagram, Facebook); platform states are in EngagePlatforms above.
  const accounts = status.accounts.filter((a) => (ENGAGE_CAPABLE as readonly string[]).includes(a.platform));
  const youtube = accounts.some((a) => a.platform === 'youtube');
  return (
    <section aria-label="Engager settings" className="space-y-5 rounded-[20px] border-[1.5px] border-black bg-white p-5">
      {accounts.length > 0 && <ul className="-mx-5 divide-y divide-[#E3E5E8]">{accounts.map((a) => <AccountRow key={a.id} a={a} onSaved={onAccounts} />)}</ul>}
      {youtube && <p className="text-[14px] text-[#4A4E55]">Comments used {status.quota.used} of the {status.quota.cap} YouTube units they may take today; the rest stays free for uploads.</p>}
      <SentLog />
    </section>
  );
}
