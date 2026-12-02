'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { PLATFORM_NAME as ACCOUNT_NAME, startConnect, twitchCategories, type Account, type Platforms, type TwitchCategory } from '@/lib/social/socialApi';
import type { DestinationDraft, SignInPlatform } from './api';
import { comingSoonLine } from '@/lib/availability';

/**
 * How a YouTube or Twitch destination connects: by signing in, or with a
 * pasted stream key. Pattern from OBS's YouTube integration and StreamYard's
 * destinations: "Connect account" sits where the stream key would go, and
 * "Use a stream key" stays one click away, so signing in never removes the
 * old path. The account picks the channel; YouTube's privacy and audience
 * and Twitch's category live with the destination; title and description
 * are per show (asked in Go live). A server without the platform's app keys
 * says so in one calm line and offers the key instead, never a dead button.
 * Connecting opens a new tab so the setup being edited is kept; coming back
 * to this tab reloads the accounts.
 */

const FIELD = 'w-full rounded-[12px] border border-[#C9CDD2] bg-white px-3 py-2.5 text-[15px] outline-none focus:border-black';

export interface Publishing { platforms: Platforms | null; accounts: Account[]; reload: () => Promise<void> }

export function ConnectMode({ d, platform, onChange }: { d: DestinationDraft; platform: SignInPlatform; onChange: (d: DestinationDraft) => void }) {
  return (
    <div role="radiogroup" aria-label={`How ${ACCOUNT_NAME[platform]} connects`} className={`${SEGMENTED} w-fit`}>
      <button type="button" role="radio" aria-checked={d.mode === 'account'} onClick={() => onChange({ ...d, mode: 'account' })} className={`${SEGMENT} ${FOCUS}`}>Sign in with {ACCOUNT_NAME[platform]}</button>
      <button type="button" role="radio" aria-checked={d.mode === 'key'} onClick={() => onChange({ ...d, mode: 'key' })} className={`${SEGMENT} ${FOCUS}`}>Stream key</button>
    </div>
  );
}

function ConnectButton({ platform, label, onProblem }: { platform: SignInPlatform; label: string; onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await startConnect(platform, platform === 'youtube' ? ['publish', 'live'] : 'live', true);
    setBusy(false);
    if (!r.ok) onProblem(r.message);
  };
  return <button type="button" onClick={() => { void go(); }} disabled={busy} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{label}</button>;
}

function TwitchCategoryField({ d, accountId, onChange }: { d: DestinationDraft; accountId?: string; onChange: (d: DestinationDraft) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<TwitchCategory[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!accountId || q.trim().length < 2) { setFound([]); return undefined; }
    const t = window.setTimeout(() => {
      void twitchCategories(accountId, q).then((r) => { if (r.ok) { setFound(r.value); setNote(r.value.length ? '' : 'No category by that name.'); } else setNote(r.message); });
    }, 300);
    return () => window.clearTimeout(t);
  }, [q, accountId]);
  return (
    <div className="text-[13px] text-[#6B6F76]">
      <label htmlFor={`cat-${d.id ?? 'new'}`}>Category</label>
      {d.categoryId
        ? <p className="mt-1 flex items-center gap-2 text-[15px] text-black">{d.categoryName}<button type="button" onClick={() => onChange({ ...d, categoryId: undefined, categoryName: undefined })} className={`rounded-full px-2 text-[13px] text-[#4A4E55] underline hover:text-black ${FOCUS}`}>Change</button></p>
        : <input id={`cat-${d.id ?? 'new'}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, e.g. Just Chatting" disabled={!accountId} className={`${FIELD} mt-1`} />}
      {!d.categoryId && found.length > 0 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded-[12px] border border-[#C9CDD2] bg-white">
          {found.map((c) => <li key={c.id}><button type="button" onClick={() => { onChange({ ...d, categoryId: c.id, categoryName: c.name }); setQ(''); setFound([]); }} className={`w-full px-3 py-2 text-left text-[15px] text-black hover:bg-[#F6F7F8] ${FOCUS}`}>{c.name}</button></li>)}
        </ul>
      )}
      {!d.categoryId && note && q.trim().length >= 2 && <p className="mt-1">{note}</p>}
    </div>
  );
}

function YoutubeFields({ d, onChange }: { d: DestinationDraft; onChange: (d: DestinationDraft) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <fieldset className="text-[13px] text-[#6B6F76]">
        <legend>Who can watch</legend>
        <div role="radiogroup" aria-label="Who can watch" className={`mt-1 ${SEGMENTED}`}>
          {([['public', 'Public'], ['unlisted', 'Unlisted'], ['private', 'Private']] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={d.privacy === v} onClick={() => onChange({ ...d, privacy: v })} className={`${SEGMENT} ${FOCUS}`}>{label}</button>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 pb-2 text-[14px] text-black">
        <input type="checkbox" checked={d.madeForKids} onChange={(e) => onChange({ ...d, madeForKids: e.target.checked })} className="h-4 w-4 accent-black" />
        Made for kids <span className="text-[#6B6F76]">(YouTube asks every stream)</span>
      </label>
    </div>
  );
}

/** The account picker and per-platform settings of a signed-in destination. */
export function SignedInFields({ d, platform, pub, onChange }: { d: DestinationDraft; platform: SignInPlatform; pub: Publishing; onChange: (d: DestinationDraft) => void }) {
  const [problem, setProblem] = useState('');
  const status = pub.platforms?.[platform];
  const name = ACCOUNT_NAME[platform];
  const saved = d.accountId ? d.savedAccount : undefined;
  if (!status?.setUp) {
    // Live wording, coming soon to Cue (never server wording); the saved channel stays visible.
    return (
      <div className="space-y-1">
        {saved !== undefined && <p className="text-[14px] text-black">{saved ? `Saved channel: ${saved.name}` : 'The saved channel was disconnected.'}</p>}
        <p className="text-[14px] text-[#4A4E55]">
          {comingSoonLine(`Going live on ${name} by signing in`, 'A stream key works now.')}{' '}
          <button type="button" onClick={() => onChange({ ...d, mode: 'key' })} className={`font-medium text-black underline ${FOCUS}`}>Use a stream key</button>
        </p>
      </div>
    );
  }
  const listed = pub.accounts.filter((a) => a.platform === platform);
  // A saved channel this list does not hold (another workspace's, or not loaded yet) is still shown as chosen.
  const keep: Account[] = saved && !listed.some((a) => a.id === saved.id)
    ? [{ id: saved.id, platform, name: `${saved.name} (saved)`, status: saved.status, connectedBy: '', mine: false, canDisconnect: false, connectedAt: '', can: { publish: false, live: saved.canLive } }]
    : [];
  const accounts = [...listed, ...keep];
  const chosen = accounts.find((a) => a.id === d.accountId);
  const needs = chosen && (chosen.status === 'reconnect' || chosen.can?.live === false);
  return (
    <div className="space-y-3">
      {accounts.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <ConnectButton platform={platform} label={`Connect ${name}`} onProblem={setProblem} />
          <span className="text-[13px] text-[#6B6F76]">Opens {name} in a new tab. Come back here when it is done.</span>
        </div>
      ) : (
        <label className="block text-[13px] text-[#6B6F76]">{platform === 'youtube' ? 'Channel' : 'Twitch channel'}
          <select value={d.accountId ?? ''} onChange={(e) => onChange({ ...d, accountId: e.target.value || undefined, categoryId: undefined, categoryName: undefined })} className={`${FIELD} mt-1`}>
            <option value="">Pick a channel</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.status === 'reconnect' ? ' (reconnect)' : a.can?.live === false ? ' (needs permission)' : ''}</option>)}
          </select>
        </label>
      )}
      {needs && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[14px] text-black">{chosen.status === 'reconnect' ? chosen.lastError || 'Cue lost access to this channel.' : 'This channel was connected for uploads only.'}</span>
          <ConnectButton platform={platform} label={chosen.status === 'reconnect' ? 'Reconnect' : 'Allow live streaming'} onProblem={setProblem} />
        </div>
      )}
      {accounts.length > 0 && <p className="text-[13px] text-[#6B6F76]">Another channel? <ConnectButton platform={platform} label={`Connect another`} onProblem={setProblem} /></p>}
      {platform === 'youtube' ? <YoutubeFields d={d} onChange={onChange} /> : <TwitchCategoryField d={d} accountId={chosen?.id} onChange={onChange} />}
      <p className="text-[13px] text-[#6B6F76]">{platform === 'youtube' ? 'Cue makes the YouTube stream for each show and ends it when you stop.' : 'Cue reads your stream key and sets the title for each show.'} You set the title when you go live.</p>
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
    </div>
  );
}
