import { readStudioSound } from '@/lib/prefs/studioSound';
import { logger } from '@/lib/logger';

/**
 * The microphone for a voiceover: the same choices as the studio (the mic
 * picked in the green room or Settings is remembered under the key
 * hooks/useMediaDevices.ts uses, and Settings > Audio's voice processing is
 * applied through lib/prefs/studioSound.ts), and the browser's reasons for
 * refusing turned into one calm line each.
 */

export interface Mic { id: string; label: string }
export type MicProblem = 'denied' | 'none' | 'busy' | 'insecure' | 'other';

/** The studio's remembered microphone (hooks/useMediaDevices.ts STORAGE_KEYS.MICROPHONE). */
const PREFERRED = 'opus_preferred_microphone';

export function preferredMic(): string | null {
  try { return localStorage.getItem(PREFERRED); } catch { return null; }
}

export function savePreferredMic(id: string): void {
  try { localStorage.setItem(PREFERRED, id); } catch { /* this visit only */ }
}

/** The microphones the browser shows (labels appear once the mic has been allowed). */
export async function listMics(): Promise<Mic[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const mics = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
    return mics.map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  } catch {
    return [];
  }
}

function problemOf(error: unknown): MicProblem {
  const name = (error as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'none';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
  return 'other';
}

const request = (deviceId: string | null) => navigator.mediaDevices.getUserMedia({
  audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), ...readStudioSound(), channelCount: 1 },
  video: false,
});

/** Opens a microphone: the one asked for, else the remembered one, else the browser's default. */
export async function openMic(deviceId: string | null): Promise<{ stream: MediaStream; id: string | null } | { problem: MicProblem }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return { problem: 'insecure' };
  const wanted = deviceId ?? preferredMic();
  try {
    const stream = await request(wanted);
    return { stream, id: stream.getAudioTracks()[0]?.getSettings().deviceId ?? wanted };
  } catch (error) {
    const problem = problemOf(error);
    // The remembered mic is gone (unplugged since): fall back to the default one.
    if (wanted && problem === 'none') {
      try {
        const stream = await request(null);
        return { stream, id: stream.getAudioTracks()[0]?.getSettings().deviceId ?? null };
      } catch (again) { logger.warn('voiceover: no microphone', { error: String(again) }); return { problem: problemOf(again) }; }
    }
    logger.warn('voiceover: microphone refused', { problem, error: String(error) });
    return { problem };
  }
}

export function stopStream(stream: MediaStream | null): void {
  for (const t of stream?.getTracks() ?? []) t.stop();
}

/** What a microphone problem means and what to do, in one line. */
export const MIC_PROBLEM: Record<MicProblem | 'lost', string> = {
  denied: 'Cue is not allowed to use your microphone. Allow it from the icon at the left of the address bar, then try again.',
  none: 'No microphone was found. Plug one in, then try again.',
  busy: 'Your microphone is in use by another app. Close that app, then try again.',
  insecure: 'This browser cannot record here. Open Cue in Chrome, Edge, Firefox or Safari.',
  other: 'The microphone could not start. Try again, or choose another one.',
  lost: 'Your microphone stopped (unplugged or switched off). Choose a microphone to go on.',
};

/** The best container this browser records sound into: WebM/Opus (Chrome, Edge, Firefox) or MP4 (Safari). */
export function recorderType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
}

/** How late the microphone delivers sound, seconds, when the browser says (Chrome does). */
export function micLatency(stream: MediaStream | null): number {
  const s = stream?.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
  return typeof s?.latency === 'number' && Number.isFinite(s.latency) ? s.latency : 0;
}
