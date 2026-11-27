'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { useStageState } from '@/lib/studio/stageStore';
import type { GuestCan } from '@/lib/studio/routing';
import { Switch } from '@/components/tape/settings/parts';

/**
 * What guests may do in this session: share a screen, chat, unmute
 * themselves (backend services/guestPermissions.ts). The host and producers
 * set it in People and are never limited themselves. Zoom's "Allow
 * participants to" and Meet's host controls work the same way, per meeting.
 *
 * For a guest this hook wraps the mic and screen controls, so every way of
 * using them (dock, keyboard, hold Space) gets the same answer and says why.
 */

const ALL: GuestCan = { screen: true, chat: true, unmute: true };

interface Options {
  role: 'host' | 'producer' | 'guest';
  socket: Socket | null;
  sessionId: string;
  me: string;
  isMicOn: boolean;
  isScreenSharing: boolean;
  toggleMic: () => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => void;
  notify: (message: string) => void;
}

const NO_IDS: string[] = [];

export function useGuestRules(o: Options) {
  const state = useStageState();
  const rules = state?.guestCan ?? ALL;
  const guest = o.role === 'guest';
  // A presenter (attendee controls) may share a screen even while guests in general may not.
  const can = guest ? { ...rules, screen: rules.screen || (state?.presenters ?? []).includes(o.me) } : ALL;
  const micHeld = guest && !rules.unmute && !(state?.mayUnmute ?? []).includes(o.me);
  const live = useRef(o);
  live.current = o;

  const toggleMic = useCallback(() => {
    const c = live.current;
    if (!c.isMicOn && micHeld) { c.notify('The host is keeping guest mics muted. Raise your hand to ask to speak.'); return; }
    c.toggleMic();
  }, [micHeld]);

  const startScreenShare = useCallback(async () => {
    const c = live.current;
    if (!can.screen) { c.notify('The host has turned off screen sharing for guests.'); return; }
    await c.startScreenShare();
  }, [can.screen]);

  // Sharing when the host turns it off: stop here too, and say why (the media server drops the track as well).
  useEffect(() => {
    const c = live.current;
    if (can.screen || !c.isScreenSharing) return;
    c.stopScreenShare();
    c.notify('The host turned off screen sharing for guests, so your share stopped.');
  }, [can.screen, o.isScreenSharing]);

  useEffect(() => {
    const { socket, sessionId } = live.current;
    if (!socket || !guest) return;
    const invited = (e: { sessionId: string }) => { if (e.sessionId === sessionId) live.current.notify('The host asked you to unmute. Your mic button works again.'); };
    socket.on('host-unmute-invite', invited);
    return () => { socket.off('host-unmute-invite', invited); };
  }, [o.socket, guest]);

  // Stable, so the People panel's rows (memoized) keep their props.
  const { socket, sessionId } = o;
  const setRule = useCallback((key: keyof GuestCan, on: boolean) => { socket?.emit('guests:set', { sessionId, [key]: on }); }, [socket, sessionId]);
  const askUnmute = useCallback((userId: string) => { socket?.emit('participant:ask-unmute', { sessionId, userId }); }, [socket, sessionId]);
  return {
    /** What I may do (always everything for the host and producers). */
    can,
    /** The session's rules for guests, for the People panel. */
    rules,
    toggleMic,
    startScreenShare,
    setRule,
    /** Guests the host already asked to unmute. */
    mayUnmute: state?.mayUnmute ?? NO_IDS,
    askUnmute,
  };
}

const ROWS: ReadonlyArray<{ key: keyof GuestCan; label: string; off: string }> = [
  { key: 'screen', label: 'Share their screen', off: 'Guests cannot share a screen.' },
  { key: 'chat', label: 'Send chat messages', off: 'Guests can read chat but not write.' },
  { key: 'unmute', label: 'Unmute themselves', off: 'Once muted, a guest stays muted until you ask them to unmute.' },
];

/** The host's and producers' switches, in People. */
export function GuestRulesCard({ rules, onChange }: { rules: GuestCan; onChange: (key: keyof GuestCan, on: boolean) => void }) {
  return (
    <section aria-label="Guests can" className="rounded-[16px] border-[1.5px] border-black bg-white">
      <p className="px-3 pt-2.5 text-[13px] font-semibold text-black">Guests can</p>
      <ul className="divide-y divide-black/10">
        {ROWS.map((r) => (
          <li key={r.key} className="flex items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium text-black">{r.label}</p>
              {!rules[r.key] && <p className="text-[12px] text-[#4A4E55]">{r.off}</p>}
            </div>
            <Switch on={rules[r.key]} label={`Guests can ${r.label.toLowerCase()}`} onChange={(on) => onChange(r.key, on)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
