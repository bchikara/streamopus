/**
 * When this browser sends its own mic for the live meeting transcript, and in
 * what windows (backend utils/meetingStitch.ts stitches them). Pure, so
 * __checks__/meeting-capture.check.mjs runs it with nothing started.
 *
 * Sent from each browser rather than taken from LiveKit on the server: the
 * browser already holds its own clean mic, so the speaker is certain (no
 * diarization), an opted-out or muted person's audio never leaves their
 * machine, and the server needs no LiveKit media client of its own.
 */

/** Each window is 8 s long and a new one starts every 6 s, so neighbours share 2 s. */
export const WINDOW_MS = 8000;
export const STEP_MS = 6000;
/** Below this peak level (0..1) a window is treated as silence and not sent. */
export const SILENCE_PEAK = 0.02;
/** After the transcriber says it is busy or down, wait this long before sending again. */
export const BACKOFF_MS = 20_000;

export interface CaptureInputs {
  /** In the room with a live meeting. */
  joined: boolean;
  ended: boolean;
  paused: boolean;
  /** This person chose not to be transcribed. */
  optedOut: boolean;
  micOn: boolean;
  hasMic: boolean;
}

/** Whether this browser should be capturing windows right now. */
export function shouldTranscribe(i: CaptureInputs): boolean {
  return i.joined && !i.ended && !i.paused && !i.optedOut && i.micOn && i.hasMic;
}

/** What a person sees about themselves, one short line. */
export function selfStatus(i: Pick<CaptureInputs, 'paused' | 'optedOut' | 'micOn' | 'ended'>): string {
  if (i.ended) return 'Meeting ended';
  if (i.optedOut) return 'You are not transcribed';
  if (i.paused) return 'Transcription paused';
  if (!i.micOn) return 'Mic off, nothing transcribed';
  return 'Your mic is transcribed';
}

/** Is a window worth sending? Quiet windows are skipped so Whisper does not invent words in silence. */
export function worthSending(peak: number, durationMs: number): boolean {
  return peak >= SILENCE_PEAK && durationMs >= 1000;
}

/** The query that tells the server where a window sits (its clock is mapped to the server's on arrival). */
export function chunkQuery(startedAt: number, durationMs: number, sentAt: number, final: boolean): string {
  const q = new URLSearchParams({ start: String(Math.round(startedAt)), dur: String(Math.round(durationMs)), sent: String(Math.round(sentAt)) });
  if (final) q.set('final', '1');
  return q.toString();
}

/** A recorder type this browser can make: WebM/Opus (Chrome, Firefox, Edge), else MP4/AAC (Safari). */
export function pickMime(isSupported: (t: string) => boolean): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return options.find((t) => isSupported(t)) ?? '';
}
