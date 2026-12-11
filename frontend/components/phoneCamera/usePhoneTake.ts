'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { logger } from '@/lib/logger';
import { readState, type PhoneState } from '@/lib/phoneCamera/phoneApi';
import { recordingOrchestrator, type PerStreamProgress } from '@/lib/recording/RecordingOrchestrator';
import { takeOriginFrom } from '@/lib/recording/takeOrigin';
import { lateStart, takeControlStore } from '@/lib/studio/takeControlStore';
import { toLocalClock } from '@/lib/recording/takePauses';

/**
 * Riverside's second camera records on the phone itself, full quality, and
 * uploads while it records; the same here, with the studio's own recorder
 * (lib/recording: segments streamed to resumable multipart uploads, a crash
 * journal, lost segments declared) as stream `phone` under the owner's take.
 * The phone follows the take by asking the server every 2 seconds (it holds
 * no studio socket): start, pause, resume, stop. A late start lines up on the
 * take's clock like any late joiner (takeOrigin, paused time left out).
 */

const POLL_MS = 2000;

/** The server's view of this phone, polled; null until the first answer. `closed` once it is turned off. */
export function usePhoneSync(key: string | null) {
  const [state, setState] = useState<PhoneState | null>(null);
  const [closed, setClosed] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const tick = async () => {
      const r = await readState(key);
      if (!alive) return;
      if (r.kind === 'closed') { setClosed(true); return; }
      setOffline(r.kind === 'offline');
      if (r.kind === 'ok') setState(r.state);
    };
    const id = window.setInterval(() => void tick(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => { alive = false; window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [key]);
  return { state, closed, offline, close: () => setClosed(true) };
}

function useProgress(): PerStreamProgress[] {
  const [list, setList] = useState<PerStreamProgress[]>([]);
  useEffect(() => recordingOrchestrator.onProgress(setList), []);
  return list;
}

async function startTake(s: PhoneState, stream: MediaStream): Promise<void> {
  const take = s.take!;
  takeControlStore.applyTake({ recordingId: take.id, recordingStartTime: take.startedAt, paused: take.pausedAt !== null, pausedAt: take.pausedAt, pauses: take.pauses, serverNow: s.serverNow });
  const origin = takeOriginFrom({ recordingStartTime: take.startedAt, participantJoinTime: s.serverNow });
  await recordingOrchestrator.start({
    recordingId: take.id, sessionId: s.sessionId, projectId: s.projectId ?? '', participantId: s.participantId,
    streams: { phone: stream }, title: s.showName, takeOrigin: origin, ...lateStart(origin),
    qualitySettings: { videoQuality: take.videoQuality, streamingQuality: '720p', audioQuality: 'high', noiseReduction: false, autoVolume: false },
  });
}

/** Records the running take on the phone; returns whether it is recording and how the upload is going. */
export function usePhoneTake(s: PhoneState | null, stream: MediaStream | null, closed: boolean) {
  const takeId = s?.take?.id ?? null;
  const paused = Boolean(s?.take?.pausedAt);
  const running = useRef<string | null>(null);
  const [recId, setRecId] = useState<string | null>(null);
  const progress = useProgress();
  const ready = Boolean(stream && s?.projectId);

  useEffect(() => {
    if (closed || !s || !stream || !ready) return;
    if (takeId && running.current !== takeId) {
      running.current = takeId;
      startTake(s, stream).then(() => setRecId(takeId)).catch((e: unknown) => { logger.error('Phone take did not start', e); running.current = null; });
    } else if (!takeId && running.current) {
      running.current = null;
      setRecId(null);
      takeControlStore.endTake();
      void recordingOrchestrator.stop().catch((e: unknown) => logger.error('Phone take did not stop', e));
    }
  }, [takeId, s, stream, ready, closed]);

  // Turned off mid-take: stop recording; what was recorded still uploads.
  useEffect(() => { if (closed && running.current) { running.current = null; setRecId(null); void recordingOrchestrator.stop().catch(() => undefined); } }, [closed]);

  useEffect(() => {
    if (!running.current || !s?.take) return;
    const at = s.take.pausedAt !== null ? toLocalClock(s.take.pausedAt, s.serverNow, Date.now()) : Date.now();
    if (paused) recordingOrchestrator.pause(at); else recordingOrchestrator.resume();
  }, [paused, s]);

  useEffect(() => { if (stream && running.current) recordingOrchestrator.updateStreams({ phone: stream }); }, [stream]);

  const recording = Boolean(takeId) && recId === takeId;
  const uploading = progress.some((p) => p.status === 'uploading' || p.status === 'recording');
  return { recording, paused, uploading, progress };
}

/** True while uploads are still going (keep the page open). */
export function useUploadsPending(): boolean {
  return useSyncExternalStore(
    (l) => recordingOrchestrator.onProgress(() => l()),
    () => recordingOrchestrator.hasPendingUploads(),
    () => false,
  );
}
