'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Hand, Loader2 } from 'lucide-react';
import { rememberToken } from '@/lib/auth/rememberToken';
import { logger } from '@/lib/logger';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT } from '../../ui';
import { apiUrl } from '../api';
import { usePageVisible, useWatchBeat, useWatchPresence } from '../useWatchBeat';
import { AudienceSide } from './AudienceSide';
import { AudienceStage } from './AudienceStage';
import { useAudience } from './useAudience';
import { StartingSoon } from '../waiting/StartingSoon';
import { RecordingNotice, useRecordingNotice } from '@/components/studio/notice/RecordingNotice';
import type { WaitingMusicSetting } from '../api';

/**
 * The live show for a large audience (Zoom Webinars attendee view, YouTube
 * Live, StreamYard On-Air): the program plays from Cue's own HLS feed, so
 * any number of people can watch without joining the video room. Beside it,
 * chat, Q&A and polls. Raise hand asks to speak; the host's "Invite to stage"
 * shows here as a banner (Zoom's "promote to panelist" prompt, never a modal
 * over the show) with the name to join under, then the green room as a guest.
 * Before the show the same layout is the waiting room: the starting-soon
 * scene in the player's frame and the same chat beside it, so the pre-show
 * conversation carries on into the live chat without a reload (Crowdcast's one
 * chat before, during and after). The socket and the chat list stay mounted
 * across the switch; only the frame changes.
 */

const RECORDING = ['recording'] as const;
const NOTHING = [] as const;

export interface WaitingScene { host: string; start: number; accent: string; music: WaitingMusicSetting }

interface Props {
  token: string; title: string; name: string; onRefresh: () => void;
  /** 'waiting': the starting-soon scene; 'live': the player. */
  phase: 'waiting' | 'live';
  scene: WaitingScene;
  /** Why chat is not open yet, when it is on for the event but closed now. */
  chatClosed?: string;
  watermark?: string | null;
}

async function acceptStage(token: string, name: string): Promise<{ sessionId: string } | string> {
  const r = await fetch(apiUrl(`/api/webinars/watch/${encodeURIComponent(token)}/stage`), {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
  const b = (await r.json().catch(() => ({}))) as { sessionId?: string; accessToken?: string; message?: string };
  if (!r.ok || !b.sessionId) return b.message ?? 'Could not join the stage. Try again.';
  if (b.accessToken) rememberToken(b.accessToken);
  return { sessionId: b.sessionId };
}

function InviteBanner({ token, defaultName }: { token: string; defaultName: string }) {
  const router = useRouter();
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const join = async () => {
    setBusy(true); setNote('');
    try {
      const r = await acceptStage(token, name.trim() || defaultName);
      if (typeof r === 'string') { setNote(r); setBusy(false); return; }
      router.push(`/studio/${r.sessionId}`);
    } catch (e) {
      logger.warn('[watch] stage invite failed', { error: (e as Error).message });
      setNote('Can’t reach Cue right now. Try again.'); setBusy(false);
    }
  };
  return (
    <section aria-label="Invited to the stage" aria-live="polite" className="space-y-3 rounded-[20px] border-2 border-black bg-[#C7F000] p-4 shadow-[0_4px_0_0_#000]">
      <p className="text-[16px] font-semibold">The host invited you to the stage</p>
      <p className="text-[14px]">You will check your camera and mic first, then join the show as a guest. People watching will see and hear you.</p>
      <label className="block text-[14px]"><span className="mb-1 block">Your name on screen</span>
        <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${INPUT} max-w-[320px]`} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void join()} className={`${BTN_PRIMARY} bg-white`}>{busy && <Loader2 size={16} className="animate-spin" />} Join the stage</button>
        <button type="button" disabled={busy} onClick={() => setDismissed(true)} className={BTN_SECONDARY}>Keep watching</button>
      </div>
      {note && <p role="status" className="text-[14px]">{note}</p>}
    </section>
  );
}

export function AudienceLive({ token, title, name, onRefresh, phase, scene, chatClosed, watermark }: Props) {
  const a = useAudience(token, 'watch', onRefresh);
  const live = phase === 'live';
  // Live watch time (certificates and the host's attendee analytics) while the page is in front, as on the embedded player.
  const visible = usePageVisible();
  useWatchBeat(token, live ? 'live' : null, visible);
  // Counted as a live viewer (ana-live-viewers), as on the embedded player.
  useWatchPresence(token, live && visible);
  const [handNote, setHandNote] = useState('');
  // Teams' webinar notice for attendees: the show records, chat and questions may be in it (server-driven, late arrivals told on connect).
  const rec = useRecordingNotice(a.recording ? RECORDING : NOTHING);
  const toggleHand = async () => {
    const r = await a.setHand(!a.me.hand);
    setHandNote(r.ok ? '' : r.message ?? 'That did not go through.');
  };
  return (
    <div className="space-y-4">
      {a.me.invite === 'open' && <InviteBanner token={token} defaultName={name} />}
      <RecordingNotice notice={rec} who={{ role: 'audience', place: null, kind: 'webinar' }} place="inline" />
      <div className="grid gap-4 lg:h-[min(70vh,640px)] lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          {live
            ? <AudienceStage title={title} connected={a.connected} watch={a.watch} unwatch={a.unwatch} onGone={onRefresh} watermark={watermark} />
            : <StartingSoon token={token} title={title} {...scene} />}
          {live && <div className="flex flex-wrap items-center gap-3">
            <button type="button" aria-pressed={a.me.hand} disabled={!a.connected} onClick={() => void toggleHand()} className={a.me.hand ? `${BTN_SECONDARY} !bg-black !text-white` : BTN_SECONDARY}>
              <Hand size={15} aria-hidden="true" /> {a.me.hand ? 'Lower hand' : 'Raise hand'}
            </button>
            {a.recording && (
              <span role="status" data-testid="audience-recording" className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-semibold">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#FF3B1F]" aria-hidden="true" />Recording
              </span>
            )}
            <p role="status" className="text-[14px] text-[#4A4E55]">{handNote || (a.me.hand ? 'The host sees your hand and may invite you to the stage.' : '')}</p>
          </div>}
        </div>
        <AudienceSide chat={a.chat} chatOn={a.chatOn} muted={a.me.muted} closed={chatClosed} view={a.view} sendChat={a.sendChat} act={a.act} />
      </div>
    </div>
  );
}
