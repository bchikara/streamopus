'use client';

import { useEffect, useState } from 'react';
import { Eye, Loader2, Square } from 'lucide-react';
import { apiOrigin } from '@/lib/api-config';

/**
 * "Test first (only you)": the real stream, made exactly as Go live makes it,
 * sent to Cue's own server under a private address and played here, so the
 * picture, sound and layout can be checked before anyone sees them. The top
 * need in the Go live research for both streamers and companies (YouTube's
 * Live Control Room preview; Twitch has none, so streamers use test keys).
 * Stops by itself after two minutes; never shown as Live, never counted as
 * streaming time. Hidden when the server is not set up for tests.
 */

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = localStorage.getItem('token');
  const res = await fetch(`${apiOrigin()}${path}`, {
    method, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'The test did not start');
  return json;
}

export function TestStream({ roomName, disabled }: { roomName: string; disabled: boolean }) {
  const [available, setAvailable] = useState(false);
  const [test, setTest] = useState<{ playerUrl: string; stopsAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [, tick] = useState(0);

  useEffect(() => { void call<{ available: boolean }>('/api/livekit/egress/test').then((r) => setAvailable(r.available)).catch(() => setAvailable(false)); }, []);
  const [watching, setWatching] = useState<number | null>(null);
  useEffect(() => {
    if (!test) return;
    // The player is open: count it as a viewer (backend viewerController pingTestViewer), on the same 1 s clock, every 30 s.
    let lastPing = 0;
    const ping = () => {
      lastPing = Date.now();
      void call<{ watching: number }>('/api/livekit/viewers/test', 'POST', { roomName }).then((r) => setWatching(r.watching)).catch(() => undefined);
    };
    ping();
    const id = window.setInterval(() => {
      if (Date.now() >= test.stopsAt) { setTest(null); return; }
      tick((n) => n + 1);
      if (Date.now() - lastPing >= 30_000) ping();
    }, 1000);
    return () => window.clearInterval(id);
  }, [test, roomName]);
  // Closing the dialog or leaving ends the test.
  useEffect(() => () => { void call('/api/livekit/egress/test/stop', 'POST', { roomName }).catch(() => undefined); }, [roomName]);

  if (!available) return null;

  const start = async () => {
    setBusy(true); setError('');
    try { setTest(await call<{ playerUrl: string; stopsAt: number }>('/api/livekit/egress/test', 'POST', { roomName })); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const stop = async () => { setTest(null); await call('/api/livekit/egress/test/stop', 'POST', { roomName }).catch(() => undefined); };
  const left = test ? Math.max(0, Math.round((test.stopsAt - Date.now()) / 1000)) : 0;

  return (
    <section aria-label="Test stream" className="space-y-2">
      {test ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[14px] font-semibold">Test stream · only you <span className="font-normal tabular-nums text-[#6B6F76]">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left</span></p>
            <button type="button" onClick={() => void stop()} className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8]"><Square size={12} aria-hidden /> Stop test</button>
          </div>
          <div className="overflow-hidden rounded-[14px] border-[1.5px] border-black bg-[#14161A]">
            <iframe src={test.playerUrl} title="Your test stream" allow="autoplay" className="aspect-video w-full" />
          </div>
          <p className="text-[12px] text-[#6B6F76]">This is what viewers would get, a few seconds behind. Nobody else can see it. It stops by itself.</p>
          {watching !== null && <p role="status" data-testid="test-watching" className="text-[12px] tabular-nums text-[#4A4E55]">{watching === 1 ? '1 watching (you): the live count works.' : `${watching} watching`}</p>}
        </>
      ) : (
        <button type="button" onClick={() => void start()} disabled={disabled || busy}
          className="flex w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2.5 text-[14px] font-medium hover:bg-[#F6F7F8] disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Eye size={15} aria-hidden />} Test first (only you)
        </button>
      )}
      {error && <p role="alert" className="text-[13px] text-[#C42A14]">{error}</p>}
    </section>
  );
}
