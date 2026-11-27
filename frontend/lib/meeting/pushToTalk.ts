import { logger } from '@/lib/logger';
import { VOICE_MAX_MS, clipMime, clipWorthSending } from './assistant';

/**
 * Push-to-talk for the meeting assistant: while the button is held, records
 * one short clip of this browser's mic into memory. It opens its own capture
 * of the same microphone, so nothing is published to the room and the room
 * mic's mute state is untouched (the panel mutes the room mic while held, so
 * others do not hear the question). No meter, no AudioContext: just a
 * MediaRecorder, stopped on release or after VOICE_MAX_MS.
 */

export interface Clip { blob: Blob; heldMs: number }
export interface PushToTalk { stop: () => Promise<Clip | null>; cancel: () => void }

export async function startClip(deviceId?: string): Promise<PushToTalk | null> {
  const mime = clipMime((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
  if (!mime || !navigator.mediaDevices?.getUserMedia) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
  } catch (e) {
    logger.warn('Assistant push-to-talk: no microphone', e);
    return null;
  }
  const parts: Blob[] = [];
  const startedAt = Date.now();
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const done = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  recorder.start();
  const cap = window.setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, VOICE_MAX_MS);

  const finish = async (): Promise<void> => {
    window.clearTimeout(cap);
    if (recorder.state !== 'inactive') recorder.stop();
    await done;
    release();
  };
  return {
    stop: async () => {
      const heldMs = Math.min(Date.now() - startedAt, VOICE_MAX_MS);
      await finish();
      const blob = new Blob(parts, { type: mime });
      parts.length = 0;
      return clipWorthSending(heldMs, blob.size) ? { blob, heldMs } : null;
    },
    cancel: () => { parts.length = 0; void finish(); },
  };
}
