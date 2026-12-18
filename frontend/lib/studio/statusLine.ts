/**
 * The one status line each role sees at the top of the studio (owner decision
 * studio-scenes-when-needed). Riverside and Zoom answer "am I being recorded?"
 * in one fixed place; StreamYard adds where the show is live. Worded per role:
 * the crew sees what is going out, a guest sees what happens to them.
 */

export type StatusTone = 'recording' | 'paused' | 'live' | 'idle';

export interface StatusText { text: string; tone: StatusTone }

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export interface CrewStatusInput {
  recording: boolean;
  recordingMs: number;
  live: boolean;
  /** Platform names the stream goes to (YouTube, Twitch). */
  platforms: readonly string[];
  /** How long the stream has been out, when known. */
  liveMs: number | null;
  audioOnly: boolean;
  /** The take is paused (the clock stands still, nothing is captured). */
  paused?: boolean;
}

/** Host and producer: "Recording · 12:03", "Live on YouTube, Twitch · 4:10", "Recording and live", "Not recording". */
export function crewStatus(i: CrewStatusInput): StatusText {
  if (i.recording && i.paused) return { text: `Paused${i.live ? ' · still live' : ''} · ${clock(i.recordingMs)}`, tone: 'paused' };
  if (i.recording && i.live) return { text: `Recording and live · ${clock(i.recordingMs)}`, tone: 'recording' };
  if (i.recording) return { text: `Recording${i.audioOnly ? ' audio' : ''} · ${clock(i.recordingMs)}`, tone: 'recording' };
  if (i.live) {
    const names = [...new Set(i.platforms)];
    const where = names.length ? ` on ${names.join(', ')}` : '';
    return { text: `Live${where}${i.liveMs !== null ? ` · ${clock(i.liveMs)}` : ''}`, tone: 'live' };
  }
  return { text: 'Not recording', tone: 'idle' };
}

export const PRODUCER_NOTE = 'You’re not seen or recorded';

export interface GuestStatusInput {
  /** On stage or backstage; null before stage state arrives. */
  place: 'stage' | 'backstage' | 'control' | null;
  recording: boolean;
  live: boolean;
  audioOnly: boolean;
  paused?: boolean;
  /** The stage is recording (whether or not this guest is on it): backstage still says so, in red, like every other seat. */
  roomRecording?: boolean;
}

/** A guest: what happens to them. Backstage they are in neither the recording nor the stream. */
export function guestStatus(i: GuestStatusInput): StatusText {
  if (i.place === 'backstage') return i.roomRecording ? { text: 'Recording on stage · you’re not recorded', tone: 'recording' } : { text: 'Backstage · not seen or recorded', tone: 'idle' };
  const recorded = i.audioOnly ? 'Your mic is being recorded' : 'You’re being recorded';
  if (i.recording && i.paused) return { text: i.live ? 'You’re live · recording paused' : 'Recording paused', tone: 'paused' };
  if (i.recording && i.live) return { text: `You’re live · ${i.audioOnly ? 'your mic is' : 'you’re'} being recorded`, tone: 'recording' };
  if (i.recording) return { text: recorded, tone: 'recording' };
  if (i.live) return { text: 'You’re live', tone: 'live' };
  return { text: 'Not recording', tone: 'idle' };
}
