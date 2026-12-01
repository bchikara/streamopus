'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY } from '../ui';
import { Group } from '../settings/parts';
import { LinesSkeleton } from '../states/Skeleton';
import { disconnect, PLATFORM_NAME, startConnect, type Account, type ConnectPurpose, type PlatformStatus, type SocialPlatform } from '@/lib/social/socialApi';
import { usePublishing } from '@/lib/social/usePublishing';
import { PlatformMark } from './PlatformMark';

/**
 * Settings > Connected accounts. Pattern from Buffer's and Later's channel
 * settings and Riverside's destinations: one card per platform, each
 * connected account a row with who connected it and one Disconnect (asked
 * once, inline, Linear-style). A platform the server has no credentials for
 * says so in one calm line instead of a dead button; an account whose access
 * lapsed says "Reconnect" on its own row, never a global banner. Coming back
 * from Google, TikTok or Twitch shows one line on how it went.
 *
 * Twitch (going live only) and YouTube's live permission follow Restream's
 * and StreamYard's destination settings: a YouTube channel connected for
 * uploads says on its own row that live streaming is not allowed yet, with
 * one button to allow it (Google's incremental consent), rather than a
 * second YouTube entry.
 */

function ReturnNote() {
  const params = useSearchParams();
  const connected = params.get('connected');
  const error = params.get('error');
  if (connected === 'youtube' || connected === 'tiktok' || connected === 'twitch') {
    return <p role="status" className="mb-5 rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[15px]">Connected {params.get('name') || PLATFORM_NAME[connected]} on {PLATFORM_NAME[connected]}.</p>;
  }
  if (error) return <p role="alert" className="mb-5 rounded-[14px] bg-[#F6F7F8] px-4 py-3 text-[15px]">{error}</p>;
  return null;
}

function AllowLive({ onProblem }: { onProblem: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await startConnect('youtube', ['publish', 'live'], false);
    if (!r.ok) { setBusy(false); onProblem(r.message); }
  };
  return <button type="button" onClick={() => { void go(); }} disabled={busy} className={BTN_SECONDARY}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Allow live streaming</button>;
}

function AccountRow({ a, onGone }: { a: Account; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const noLive = a.platform === 'youtube' && a.status === 'connected' && a.can && !a.can.live;
  const remove = async () => {
    setBusy(true);
    const r = await disconnect(a.id);
    setBusy(false);
    if (r.ok) onGone(); else { setProblem(r.message); setAsking(false); }
  };
  return (
    <li data-testid="connected-account" className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
      <span className="flex min-w-0 items-center gap-3">
        {a.avatarUrl
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={a.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-9 w-9 shrink-0 rounded-full border border-[#E3E5E8] object-cover" />
          : <PlatformMark platform={a.platform} />}
        <span className="min-w-0">
          <span className="block truncate font-medium">{a.name}{a.handle ? <span className="ml-1.5 font-normal text-[#6B6F76]">{a.handle}</span> : null}</span>
          <span className="block text-[14px] text-[#6B6F76]">{a.status === 'reconnect' ? a.lastError || 'Cue lost access. Reconnect it.' : a.mine ? 'Connected by you' : `Connected by ${a.connectedBy}`}</span>
          {noLive && <span className="block text-[14px] text-[#6B6F76]">Uploads only. Going live by signing in needs one more permission.</span>}
          {problem && <span className="block text-[14px] text-[#C42A14]">{problem}</span>}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
      {noLive && !asking && <AllowLive onProblem={setProblem} />}
      {a.canDisconnect && (asking
        ? <span className="flex items-center gap-2">
            <span className="text-[14px]">Disconnect {a.name}?</span>
            <button type="button" onClick={() => { void remove(); }} disabled={busy} className={BTN_DANGER_SM}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}Disconnect</button>
            <button type="button" autoFocus onClick={() => setAsking(false)} className={BTN_SECONDARY}>Keep</button>
          </span>
        : <button type="button" onClick={() => setAsking(true)} className={BTN_SECONDARY}>Disconnect</button>)}
      </span>
    </li>
  );
}

const HINT: Record<SocialPlatform, string> = {
  youtube: 'Upload exports and clips to a YouTube channel, with title, description, chapters and thumbnail, and go live on it without a stream key.',
  tiktok: 'Send clips to TikTok, as drafts in your TikTok inbox or as posts.',
  twitch: 'Go live on your Twitch channel without pasting a stream key. Cue sets the title and category for each show.',
};

/** What Connect asks each platform for. */
const PURPOSE: Record<SocialPlatform, ConnectPurpose | undefined> = { youtube: undefined, tiktok: undefined, twitch: 'live' };

function PlatformCard({ platform, status, accounts, onChange }: { platform: SocialPlatform; status?: PlatformStatus; accounts: Account[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const start = async () => {
    setBusy(true); setProblem('');
    const r = await startConnect(platform, PURPOSE[platform], false);
    if (!r.ok) { setBusy(false); setProblem(r.message); }
  };
  const setUp = status?.setUp ?? false;
  const reconnect = accounts.some((a) => a.status === 'reconnect');
  return (
    <Group title={PLATFORM_NAME[platform]}>
      <div data-testid={`platform-${platform}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
        <div className="flex min-w-0 max-w-[480px] items-start gap-3">
          <PlatformMark platform={platform} />
          <div>
            <p className="text-[14px] leading-snug text-[#4A4E55]">{setUp ? HINT[platform] : status?.message || `Connecting ${PLATFORM_NAME[platform]} is not set up on this server yet.`}</p>
            {setUp && status?.reviewNote && <p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{status.reviewNote}</p>}
            {problem && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{problem}</p>}
          </div>
        </div>
        {setUp && <button type="button" onClick={() => { void start(); }} disabled={busy} className={BTN_SECONDARY}>
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{reconnect ? 'Reconnect' : accounts.length ? 'Connect another' : 'Connect'}
        </button>}
      </div>
      {accounts.length > 0 && <ul className="divide-y divide-[#E3E5E8]">{accounts.map((a) => <AccountRow key={a.id} a={a} onGone={onChange} />)}</ul>}
    </Group>
  );
}

export function ConnectedAccounts() {
  const { platforms, accounts, error, loaded, reload } = usePublishing();
  if (!loaded) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading connected accounts" lines={4} /></div>;
  return (
    <div className="space-y-8">
      <ReturnNote />
      {error && <p role="alert" className="text-[15px] text-[#C42A14]">{error}</p>}
      {(['youtube', 'tiktok', 'twitch'] as const).map((p) => (
        <PlatformCard key={p} platform={p} status={platforms?.[p]} accounts={accounts.filter((a) => a.platform === p)} onChange={() => { void reload(); }} />
      ))}
      <p className="text-[14px] text-[#4A4E55]">Connected accounts belong to this workspace: its editors can publish to them and go live on them. Disconnecting tells the platform to forget Cue&apos;s access.</p>
    </div>
  );
}
