'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { askText, askVoice, fetchAssistant, removeAsk, saveAssistant, type AskReply } from '@/lib/meeting/assistantApi';
import { failureLine, mergeAsk, type AskView, type AssistantSettings, type AssistantState } from '@/lib/meeting/assistant';
import { startClip, type PushToTalk } from '@/lib/meeting/pushToTalk';

/**
 * The meeting assistant as this browser sees it: the host's settings (pushed
 * as `meeting:assistant` when they change), whether I may ask, my own answers
 * (private until shared), and asking by text or by holding to talk. Sharing
 * goes over the studio socket (`assistant:share`, backend
 * socket/handlers/assistantHandlers.ts).
 */

export interface AssistantView extends AssistantState {
  loaded: boolean;
  busy: 'text' | 'voice' | null;
  holding: boolean;
  error: string | null;
  ask: (question: string) => Promise<boolean>;
  hold: () => Promise<boolean>;
  release: () => Promise<void>;
  share: (id: string) => void;
  remove: (id: string) => void;
  update: (s: Partial<AssistantSettings>) => Promise<boolean>;
}

const EMPTY: AssistantState = { settings: { enabled: true, who: 'everyone' }, canAsk: false, signedIn: false, aiAvailable: false, asks: [] };

function useAssistantState(sessionId: string, socket: Socket | null) {
  const [state, setState] = useState<AssistantState>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const r = await fetchAssistant(sessionId);
    if (!r.ok || !r.body?.settings) return;
    const b = r.body;
    setState({ settings: b.settings ?? EMPTY.settings, canAsk: Boolean(b.canAsk), signedIn: Boolean(b.signedIn), aiAvailable: Boolean(b.aiAvailable), asks: b.asks ?? [], policy: b.policy, aiWriting: b.aiWriting });
    setLoaded(true);
  }, [sessionId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!socket) return;
    // Who may ask depends on my role and account; the server works it out again.
    const onSettings = (p: { sessionId: string } & AssistantSettings) => { if (p.sessionId === sessionId) void load(); };
    const onShared = (p: { askId: string }) => setState((s) => ({ ...s, asks: s.asks.map((a) => (a.id === p.askId ? { ...a, shared: true } : a)) }));
    socket.on('meeting:assistant', onSettings);
    socket.on('assistant:shared', onShared);
    return () => { socket.off('meeting:assistant', onSettings); socket.off('assistant:shared', onShared); };
  }, [socket, sessionId, load]);
  return { state, setState, loaded };
}

type Mic = { on: boolean; toggle: () => void; deviceId?: string };
type Busy = 'text' | 'voice' | null;
type Landed = (r: { ok: boolean; status: number; body: AskReply | null }) => boolean;

function useHoldToTalk(sessionId: string, mic: Mic, busy: Busy, setBusy: (b: Busy) => void, setError: (e: string | null) => void, landed: Landed) {
  const [holding, setHolding] = useState(false);
  const clip = useRef<PushToTalk | null>(null);
  const unmuteAfter = useRef(false);
  const pressed = useRef(false);

  const hold = useCallback(async () => {
    if (clip.current || busy) return false;
    setError(null);
    // The room does not hear the question: the room mic is muted while held, then turned back on.
    unmuteAfter.current = mic.on;
    if (mic.on) mic.toggle();
    pressed.current = true;
    const c = await startClip(mic.deviceId);
    if (!c) { setError('Cue cannot use your microphone here. Type the question instead.'); if (unmuteAfter.current) mic.toggle(); unmuteAfter.current = false; return false; }
    // Let go before the mic opened: nothing to ask.
    if (!pressed.current) { c.cancel(); return false; }
    clip.current = c;
    setHolding(true);
    return true;
  }, [busy, mic, setError]);

  const release = useCallback(async () => {
    pressed.current = false;
    const c = clip.current;
    clip.current = null;
    setHolding(false);
    if (unmuteAfter.current) { unmuteAfter.current = false; mic.toggle(); }
    if (!c) return;
    const got = await c.stop();
    if (!got) { setError('Hold the button while you ask, then let go.'); return; }
    setBusy('voice');
    landed(await askVoice(sessionId, got.blob));
    setBusy(null);
  }, [sessionId, landed, mic, setBusy, setError]);

  useEffect(() => () => { clip.current?.cancel(); }, []);
  return { holding, hold, release };
}

export function useAssistant(sessionId: string, socket: Socket | null, mic: Mic): AssistantView {
  const { state, setState, loaded } = useAssistantState(sessionId, socket);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);

  const landed = useCallback<Landed>((r) => {
    if (r.ok && r.body?.ask) { const a = { ...r.body.ask, ai: r.body.ai }; setState((s) => ({ ...s, asks: mergeAsk(s.asks, a) })); return true; }
    setError(failureLine(r.status, r.body?.code, r.body?.message));
    return false;
  }, [setState]);

  const ask = useCallback(async (question: string) => {
    setBusy('text'); setError(null);
    const ok = landed(await askText(sessionId, question));
    setBusy(null);
    return ok;
  }, [sessionId, landed]);
  const { holding, hold, release } = useHoldToTalk(sessionId, mic, busy, setBusy, setError, landed);

  const share = useCallback((id: string) => { socket?.emit('assistant:share', { sessionId, askId: id }); }, [socket, sessionId]);
  const remove = useCallback((id: string) => {
    setState((s) => ({ ...s, asks: s.asks.filter((a) => a.id !== id) }));
    void removeAsk(sessionId, id);
  }, [sessionId, setState]);
  const update = useCallback(async (next: Partial<AssistantSettings>) => {
    const r = await saveAssistant(sessionId, next);
    if (r.ok && r.body?.settings) { const settings = r.body.settings; setState((s) => ({ ...s, settings, canAsk: settings.enabled })); }
    return r.ok;
  }, [sessionId, setState]);

  return { ...state, loaded, busy, holding, error, ask, hold, release, share, remove, update };
}

export type { AskView };
