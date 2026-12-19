'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY, FOCUS } from '../ui';
import { Group } from '../settings/parts';
import { LinesSkeleton } from '../states/Skeleton';
import { disconnect, isSocialPlatform, PLATFORM_NAME, SOCIAL_PLATFORMS, startConnect, type Account, type ConnectPurpose, type PlatformStatus, type SocialPlatform } from '@/lib/social/socialApi';
import { usePublishing } from '@/lib/social/usePublishing';
import { useHealth } from '@/lib/social/health';
import { dayText, type AccountHealth } from '@/lib/social/healthWords';
import { PlatformMark } from './PlatformMark';
import { HowToConnect } from '../help/HowToConnect';
import { socialGuideId } from '@/lib/help/connectGuideTypes';
import { comingSoonLine, type Availability } from '@/lib/availability';
import { AvailabilityChip } from '../states/Availability';

/**
 * Settings > Publishing accounts. Pattern from Buffer's and Later's channel
 * settings and Riverside's destinations: one card per platform, each
 * connected account a row with who connected it and one Disconnect (asked
 * once, inline, Linear-style). Each card carries one status chip (Ready /
 * Connect / Coming soon, states/Availability.tsx: Linear integrations, Stripe
 * account badges). A platform Cue has not turned on yet says "coming soon to
 * Cue" in one calm line with no button (Buffer's unshipped channels), never
 * what to set on a server; an account whose access
 * lapsed says "Reconnect" on its own row, never a global banner. Coming back
 * from Google, TikTok, Facebook, LinkedIn, X or Twitch shows one line on how it went. Instagram
 * and Facebook follow Buffer's Meta flow: one Facebook sign-in adds every
 * Page (or linked Instagram professional account) the person picked.
 *
 * Twitch (going live only) and YouTube's live permission follow Restream's
 * and StreamYard's destination settings: a YouTube channel connected for
 * uploads says on its own row that live streaming is not allowed yet, with
 * one button to allow it (Google's incremental consent), rather than a
 * second YouTube entry.
 *
 * A sign-in that ends in a few days says so on its row with a Reconnect
 * (Later's warning before a connection expires), from GET /api/social/health.
 */

function ReturnNote() {
  const params = useSearchParams();
  const connected = params.get('connected');
  const error = params.get('error');
  if (isSocialPlatform(connected)) {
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

/** "Sign-in ends Friday, Dec 12. Reconnect": signing in again before it lapses. */
function Expiring({ a, endsAt }: { a: Account; endsAt?: string }) {
  const [problem, setProblem] = useState('');
  const go = async () => {
    const r = await startConnect(a.platform, undefined, false);
    if (!r.ok) setProblem(r.message);
  };
  return (
    <span className="block text-[14px] text-[#4A4E55]" data-testid={`account-expiring-${a.id}`}>
      Sign-in ends {endsAt ? dayText(endsAt) : 'soon'}.{' '}
      <button type="button" onClick={() => { void go(); }} className={`font-medium text-black underline ${FOCUS}`}>Reconnect</button>
      {problem && <span className="block text-[#C42A14]">{problem}</span>}
    </span>
  );
}

function AccountRow({ a, health, onGone }: { a: Account; health?: AccountHealth; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const noLive = a.platform === 'youtube' && a.status === 'connected' && a.can && !a.can.live;
  // The Engager asks for the comment permissions (YouTube force-ssl, Instagram/Facebook comment permissions) only when the person wants it.
  const canComment = (a.platform === 'youtube' || a.platform === 'instagram' || a.platform === 'facebook') && a.status === 'connected';
  const allowComments = async () => {
    const r = await startConnect(a.platform, ['publish', 'engage'], false);
    if (!r.ok) setProblem(r.message);
  };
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
          {a.status === 'connected' && health?.state === 'expiring' && <Expiring a={a} endsAt={health.endsAt} />}
          {noLive && <span className="block text-[14px] text-[#6B6F76]">Uploads only. Going live by signing in needs one more permission.</span>}
          {canComment && a.can && (a.can.engage
            ? <span className="block text-[14px] text-[#6B6F76]">Comments can be answered in Publish &gt; Comments.</span>
            : <button type="button" onClick={() => { void allowComments(); }} className={`mt-0.5 block text-left text-[14px] font-medium underline ${FOCUS}`}>Answer comments from Cue: allow it</button>)}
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
  instagram: 'Post Reels to an Instagram professional account linked to a Facebook Page. You sign in with Facebook.',
  facebook: 'Post videos and Reels to Facebook Pages you manage.',
  linkedin: 'Post exports and clips to your LinkedIn profile, or to a Company Page you manage, with your text.',
  x: 'Post clips to X with your text: up to 140 seconds, 280 characters.',
  twitch: 'Go live on your Twitch channel without pasting a stream key. Cue sets the title and category for each show.',
};

/** What a Meta account must be before it can connect, said before the person leaves for Facebook. */
const NEEDS: Partial<Record<SocialPlatform, string>> = {
  instagram: 'Needs a Business or Creator account linked to a Facebook Page.',
};

/** What Connect asks each platform for. */
const PURPOSE: Partial<Record<SocialPlatform, ConnectPurpose>> = { twitch: 'live' };

function PlatformCard({ platform, status, accounts, health, onChange }: { platform: SocialPlatform; status?: PlatformStatus; accounts: Account[]; health: AccountHealth[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const start = async () => {
    setBusy(true); setProblem('');
    const r = await startConnect(platform, PURPOSE[platform], false);
    if (!r.ok) { setBusy(false); setProblem(r.message); }
  };
  const setUp = status?.setUp ?? false;
  const reconnect = accounts.some((a) => a.status === 'reconnect');
  const state: Availability = !setUp ? 'soon' : accounts.some((a) => a.status === 'connected') ? 'ready' : 'connect';
  return (
    <Group title={PLATFORM_NAME[platform]}>
      <div data-testid={`platform-${platform}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
        <div className="flex min-w-0 max-w-[480px] items-start gap-3">
          <PlatformMark platform={platform} />
          <div>
            <AvailabilityChip state={state} testId={`platform-state-${platform}`} />
            <p className="mt-1.5 text-[14px] leading-snug text-[#4A4E55]">{HINT[platform]}</p>
            {!setUp && <p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{comingSoonLine(platform === 'twitch' ? 'Going live on Twitch by signing in' : `Publishing to ${PLATFORM_NAME[platform]}`, platform === 'twitch' ? 'A stream key works now.' : undefined)}</p>}
            {setUp && NEEDS[platform] && <p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{NEEDS[platform]}</p>}
            {setUp && status?.reviewNote && <p className="mt-1 text-[14px] leading-snug text-[#4A4E55]">{status.reviewNote}</p>}
            {problem && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{problem}</p>}
            <HowToConnect guide={socialGuideId(platform)} className="mt-1.5" />
          </div>
        </div>
        {setUp && <button type="button" onClick={() => { void start(); }} disabled={busy} className={BTN_SECONDARY}>
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{reconnect ? 'Reconnect' : accounts.length ? 'Connect another' : 'Connect'}
        </button>}
      </div>
      {accounts.length > 0 && <ul className="divide-y divide-[#E3E5E8]">{accounts.map((a) => <AccountRow key={a.id} a={a} health={health.find((h) => h.id === a.id)} onGone={onChange} />)}</ul>}
    </Group>
  );
}

/**
 * Settings > Publishing accounts (the six publish platforms) and Settings >
 * Live sources (Twitch, and YouTube's live permission on the same channel):
 * one component, the platforms passed in (lib/settings/sections.ts).
 */
export function ConnectedAccounts({ platforms: shown = SOCIAL_PLATFORMS, purpose = 'publish' }: { platforms?: readonly SocialPlatform[]; purpose?: 'publish' | 'live' }) {
  const { platforms, accounts, error, loaded, reload } = usePublishing();
  const { accounts: health } = useHealth();
  if (!loaded) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading connected accounts" lines={4} /></div>;
  return (
    <div className="space-y-8">
      <ReturnNote />
      {error && <p role="alert" className="text-[15px] text-[#C42A14]">{error}</p>}
      {shown.map((p) => (
        <PlatformCard key={p} platform={p} status={platforms?.[p]} accounts={accounts.filter((a) => a.platform === p)} health={health ?? []} onChange={() => { void reload(); }} />
      ))}
      <p className="text-[14px] text-[#4A4E55]">{purpose === 'live'
        ? 'These accounts belong to this workspace: its editors can go live on them from a setup. Disconnecting tells the platform to forget Cue\u2019s access.'
        : 'These accounts belong to this workspace: its editors can publish to them. Disconnecting tells the platform to forget Cue\u2019s access and deletes the comments Cue pulled from it.'}</p>
    </div>
  );
}
