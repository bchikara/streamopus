'use client';

import { useCallback, useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, LIST_CARD } from '@/components/tape/ui';
import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { STREAM_STARTED_EVENT, STREAM_STOPPED_EVENT } from '@/hooks/useLiveStatus';
import { useServerLive } from '@/components/studio/modals/useServerLive';
import { runningStreams, type ServerStream } from '@/lib/studio/liveState';

/**
 * Go live as a producer (owner decision 2026-11-24). Producers stream with
 * the host's saved setups only, and only while the host is in the studio;
 * the stream keys stay on the server (backend controllers/hostSetupsController,
 * livekitController startEgress with `setupId`). Stopping works any time and
 * reads the running streams from the server (list on open, then `live-state`
 * pushes), so it survives a refresh.
 * Riverside: internal producers can run the live stream; Talk Studio: co-hosts
 * go live only with the host present.
 */

interface HostSetup { id: string; name: string; isDefault: boolean; scenes?: number; destinations: Array<{ platform: string; label: string | null; format: string }> }
type Load = { kind: 'loading' } | { kind: 'ready'; setups: HostSetup[] } | { kind: 'host-away'; message: string } | { kind: 'error'; message: string };

async function call(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${apiOrigin()}${path}`, {
    ...init, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, body };
}

const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);

function useHostSetups(sessionId: string, open: boolean): { load: Load; reload: () => void } {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const reload = useCallback(() => {
    setLoad({ kind: 'loading' });
    call(`/api/sessions/${sessionId}/host-setups`)
      .then(({ ok, status, body }) => {
        if (ok) setLoad({ kind: 'ready', setups: (body.setups as HostSetup[] | undefined) ?? [] });
        else if (status === 409) setLoad({ kind: 'host-away', message: text(body.message, 'The host needs to be in the studio to go live.') });
        else setLoad({ kind: 'error', message: text(body.message, 'Could not load the host’s setups.') });
      })
      .catch((err) => { logger.warn('[ProducerLive] setups failed', { error: String(err) }); setLoad({ kind: 'error', message: 'Could not load the host’s setups.' }); });
  }, [sessionId]);
  useEffect(() => { if (open) reload(); }, [open, reload]);
  return { load, reload };
}

export function ProducerLivePanel({ isOpen, onClose, sessionId, preferSetupId, onSetup }: { isOpen: boolean; onClose: () => void; sessionId: string; preferSetupId?: string; /** Going live with a setup that has scenes makes them the session's, so the stream draws them. */ onSetup?: (setupId: string) => void }) {
  const { load, reload } = useHostSetups(sessionId, isOpen);
  const [streams, setStreams] = useState<ServerStream[]>([]);
  useServerLive({ isOpen, room: sessionId, onStreams: setStreams });
  const running = runningStreams(streams);
  const live = { live: running.length > 0, destinations: running.reduce((n, x) => n + x.destinations, 0), failing: running.reduce((n, x) => n + x.failing, 0) };
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setups = load.kind === 'ready' ? load.setups : [];
  const chosen = picked ?? setups.find((s) => s.id === preferSetupId)?.id ?? setups.find((s) => s.isDefault)?.id ?? setups[0]?.id ?? null;
  // StreamYard keeps Go live off until a destination is on: a setup with none has nowhere to stream (studio roles audit #11).
  const noDestinations = load.kind === 'ready' && setups.length > 0 && !(setups.find((s) => s.id === chosen)?.destinations.length);

  const goLive = async () => {
    if (!chosen) return;
    setBusy(true); setError(null);
    if (setups.find((s) => s.id === chosen)?.scenes) onSetup?.(chosen);
    const r = await call('/api/livekit/egress/start', { method: 'POST', body: JSON.stringify({ roomName: sessionId, setupId: chosen }) }).catch(() => null);
    setBusy(false);
    if (r?.ok) { window.dispatchEvent(new Event(STREAM_STARTED_EVENT)); onClose(); return; }
    setError(text(r?.body.error, 'The stream could not start. Try again in a minute.'));
    if (r?.status === 409) reload();
  };

  const stop = async () => {
    setBusy(true); setError(null);
    window.dispatchEvent(new Event(STREAM_STOPPED_EVENT));
    const ids = running.map((s) => s.egressId);
    const results = await Promise.all(ids.map((egressId) => call('/api/livekit/egress/stop', { method: 'POST', body: JSON.stringify({ egressId }) }).catch(() => null)));
    setBusy(false);
    if (results.some((r) => !r?.ok)) setError('Some streams did not stop. Try again.');
  };

  return (
    <Modal open={isOpen} onClose={onClose} title={live.live ? 'You are live' : 'Go live'}
      description={live.live ? 'The stream goes out with the host’s setup. Only the host can end the session.' : 'Stream with one of the host’s saved setups. Their stream keys stay private.'}>
      <div className="space-y-4" data-testid="producer-live-panel">
        {live.live ? (
          <p className="text-[14px]">Live to {live.destinations} {live.destinations === 1 ? 'destination' : 'destinations'}{live.failing ? `, ${live.failing} failing` : ''}.</p>
        ) : load.kind === 'loading' ? (
          <p className="text-[14px] text-[#4A4E55]">Loading the host’s setups…</p>
        ) : load.kind === 'host-away' || load.kind === 'error' ? (
          <p role="status" className="text-[14px] text-[#4A4E55]">{load.message} <button type="button" onClick={reload} className="font-medium text-black underline">Check again</button></p>
        ) : setups.length === 0 ? (
          <p className="text-[14px] text-[#4A4E55]">The host has no saved setups yet. They can add destinations in Setups.</p>
        ) : (
          <ul role="radiogroup" aria-label="Host's setups" className={LIST_CARD}>
            {setups.map((s) => (
              <li key={s.id}>
                <button type="button" role="radio" aria-checked={chosen === s.id} onClick={() => setPicked(s.id)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-[14px] ${chosen === s.id ? 'font-semibold' : ''}`}>
                  <span className="min-w-0 truncate">{s.name}</span>
                  <span className="shrink-0 text-[12px] text-[#4A4E55]">{s.destinations.map((d) => d.label || d.platform).join(', ') || 'No destinations'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!live.live && noDestinations && <p role="status" className="text-[13px] text-[#4A4E55]">This setup has no destinations. The host adds them in Setups.</p>}
        {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>Close</button>
          {live.live
            ? <button type="button" onClick={() => void stop()} disabled={busy} className={BTN_SECONDARY}>Stop stream</button>
            : <button type="button" onClick={() => void goLive()} disabled={busy || !chosen || load.kind !== 'ready' || noDestinations} className={BTN_PRIMARY}><Radio size={16} /> {busy ? 'Starting…' : 'Go live'}</button>}
        </div>
      </div>
    </Modal>
  );
}
