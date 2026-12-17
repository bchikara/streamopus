import { logger } from '@/lib/logger';
import { sendChunk } from './api';
import { BACKOFF_MS, STEP_MS, WINDOW_MS, chunkQuery, pickMime, worthSending } from './capture';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';

/**
 * Records this browser's mic in overlapping windows (lib/meeting/capture.ts)
 * and sends each to Cue for the live transcript. Audio only, never stored:
 * each window lives in memory until it is sent, then is dropped. Stopping
 * (pause, opt-out, mic off, leaving) throws away windows still recording,
 * so nothing said after the stop is ever sent.
 */

export type CaptureTrouble = 'busy' | 'down' | null;

interface Window { recorder: MediaRecorder; parts: Blob[]; startedAt: number; peak: number; discard: boolean }

/** At most this many windows wait to be sent; older ones are dropped (live text, not a recording). */
const MAX_QUEUED = 3;

function levelMeter(track: MediaStreamTrack): { read: () => number; close: () => void } {
  const hold = holdAudioContext();
  try {
    if (!hold) throw new Error('Web Audio unavailable');
    const analyser = hold.ctx.createAnalyser();
    analyser.fftSize = 1024;
    const src = hold.ctx.createMediaStreamSource(new MediaStream([track]));
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    return {
      read: () => { analyser.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); return p; },
      close: () => { src.disconnect(); hold.release(); },
    };
  } catch {
    hold?.release();
    // No Web Audio: send every window and let the server's silence handling cope.
    return { read: () => 1, close: () => undefined };
  }
}

/** Where a window goes: the meeting transcript by default, the studio's live transcript (lib/studio/liveTranscript.ts) otherwise. */
export type ChunkPost = (sessionId: string, audio: Blob, query: string) => Promise<{ ok: boolean; status: number; body: unknown }>;

function sender(sessionId: string, onTrouble: (t: CaptureTrouble) => void, post: ChunkPost) {
  const queue: Array<{ blob: Blob; query: string }> = [];
  let sending = false;
  let restUntil = 0;
  const next = async (): Promise<void> => {
    if (sending) return;
    const item = queue.shift();
    if (!item) return;
    sending = true;
    try {
      if (Date.now() < restUntil) return;
      const r = await post(sessionId, item.blob, item.query);
      if (r.status === 503) { restUntil = Date.now() + BACKOFF_MS; onTrouble((r.body as { code?: string } | null)?.code === 'transcriber-busy' ? 'busy' : 'down'); }
      // The workspace's meeting rules do not transcribe this person (backend utils/meetingPolicy.ts): stop sending for this capture.
      else if (r.status === 403) restUntil = Number.POSITIVE_INFINITY;
      else if (r.ok) onTrouble(null);
    } finally {
      sending = false;
      void next();
    }
  };
  return (blob: Blob, query: string) => {
    queue.push({ blob, query });
    while (queue.length > MAX_QUEUED) queue.shift();
    void next();
  };
}

export function startCapture(sessionId: string, track: MediaStreamTrack, onTrouble: (t: CaptureTrouble) => void, post: ChunkPost = sendChunk): () => void {
  const mime = pickMime((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
  if (!mime) { logger.warn('Meeting transcript: this browser cannot record audio'); return () => undefined; }
  const meter = levelMeter(track);
  const send = sender(sessionId, onTrouble, post);
  const open = new Set<Window>();
  const sample = window.setInterval(() => { const p = meter.read(); for (const w of open) w.peak = Math.max(w.peak, p); }, 100);

  const begin = () => {
    let recorder: MediaRecorder;
    try { recorder = new MediaRecorder(new MediaStream([track]), { mimeType: mime }); } catch (e) { logger.warn('Meeting transcript: recorder failed', e); return; }
    const w: Window = { recorder, parts: [], startedAt: Date.now(), peak: 0, discard: false };
    recorder.ondataavailable = (e) => { if (e.data.size) w.parts.push(e.data); };
    recorder.onstop = () => {
      open.delete(w);
      const dur = Date.now() - w.startedAt;
      if (!w.discard && worthSending(w.peak, dur)) send(new Blob(w.parts, { type: mime }), chunkQuery(w.startedAt, dur, Date.now(), false));
      w.parts = [];
    };
    open.add(w);
    recorder.start();
    window.setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, WINDOW_MS);
  };

  begin();
  const step = window.setInterval(begin, STEP_MS);
  return () => {
    window.clearInterval(step);
    window.clearInterval(sample);
    for (const w of open) { w.discard = true; if (w.recorder.state !== 'inactive') w.recorder.stop(); }
    meter.close();
  };
}
