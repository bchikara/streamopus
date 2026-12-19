/**
 * What everyone is told when a session starts or stops capturing them
 * (owner: "if host records, everyone should automatically be notified, like
 * Teams does"). Pure, so __checks__/recording-notice.check.mjs runs it.
 *
 * The pattern is Microsoft Teams': a banner across the top for everyone, still
 * there until they close it ("Recording has started. By attending this
 * meeting, you agree to being included." with a privacy link), shown again to
 * anyone who arrives while it runs, plus a red indicator that never goes away
 * while it runs. Google Meet's short "Recording stopped" closes the loop.
 * Zoom's blocking "This meeting is being recorded" dialog is deliberately not
 * copied: it stops the call for a routine event.
 *
 * The banner is driven by the session's state from the server (the socket's
 * recording-started / recording-state-sync / recording-stopped, the meeting
 * room's `recording`, the watch page's `audience:recording`), never by the
 * host's own client, so nobody can miss it.
 */

export type Capture = 'recording' | 'transcript';
export type NoticeRole = 'host' | 'producer' | 'guest' | 'audience';
export type NoticePlace = 'stage' | 'backstage' | 'control' | null;
export type NoticeKind = 'show' | 'meeting' | 'webinar';

export interface NoticeInput {
  role: NoticeRole;
  /** Where a guest is (stage, backstage); a producer off stage is 'control'. */
  place: NoticePlace;
  kind: NoticeKind;
  capture: readonly Capture[];
  /** The take records sound only. */
  audioOnly?: boolean;
}

export interface NoticeText {
  title: string;
  body: string;
  /** This person is in the recording: the announcement is assertive. */
  recorded: boolean;
}

/** The privacy policy's section on recording and transcription consent. */
export const PRIVACY_HREF = '/privacy#consent';

const has = (c: readonly Capture[], x: Capture) => c.includes(x);

function what(capture: readonly Capture[]): string {
  return has(capture, 'transcript') && has(capture, 'recording') ? 'Recording and transcription have' : has(capture, 'transcript') ? 'Transcription has' : 'Recording has';
}

const JOINERS = 'Everyone here has been told, and anyone who joins later is told when they arrive.';

function showText(i: NoticeInput): NoticeText {
  const both = has(i.capture, 'transcript');
  if (i.role === 'host') return { title: both ? 'You’re recording and transcribing' : 'You’re recording', body: JOINERS, recorded: true };
  if (i.role === 'producer' || i.place === 'control') {
    return { title: `${what(i.capture)} started`, body: 'You run the show off stage, so you’re not recorded. Everyone on stage is.', recorded: false };
  }
  if (i.place === 'backstage') {
    return { title: `${what(i.capture)} started on stage`, body: 'You’re backstage, so you’re not recorded. You will be once you join the stage.', recorded: false };
  }
  if (i.place === 'stage') {
    const you = i.audioOnly ? 'Your mic is being recorded' : 'You’re being recorded';
    return { title: both ? `${you} and transcribed` : you, body: 'This show is being recorded. By staying on stage, you agree to being included.', recorded: true };
  }
  return { title: `${what(i.capture)} started`, body: 'Everyone on stage is being recorded.', recorded: false };
}

/** The banner's words for this person, or null when nothing is being captured. */
export function noticeText(i: NoticeInput): NoticeText | null {
  if (i.capture.length === 0) return null;
  if (i.kind === 'webinar' || i.role === 'audience') {
    return { title: 'This event is being recorded', body: 'Messages you send in chat and questions you ask may be included.', recorded: false };
  }
  if (i.kind === 'meeting') {
    if (i.role === 'host') return { title: 'You’re recording this meeting', body: JOINERS, recorded: true };
    return { title: `${what(i.capture)} started`, body: 'By staying in this meeting, you agree to being included in the recording.', recorded: true };
  }
  return showText(i);
}

/** The short line when it ends. */
export function stoppedText(was: readonly Capture[]): string {
  return has(was, 'recording') && has(was, 'transcript') ? 'Recording and transcription stopped' : has(was, 'transcript') && !has(was, 'recording') ? 'Transcription stopped' : 'Recording stopped';
}

/** The always-on indicator for a guest backstage while the stage records (they are not in it). */
export const BACKSTAGE_RECORDING = 'Recording on stage · you’re not recorded';

/**
 * The banner's life. `banner` from the moment capture starts (or from arrival
 * while it runs) until the person closes it; closed stays closed for this take
 * unless something new is captured (a transcript switched on mid-take); a
 * short `stopped` line when it ends.
 */
export interface NoticeState {
  capture: readonly Capture[];
  /** What the person has closed the banner for during this take. */
  acknowledged: readonly Capture[];
  phase: 'banner' | 'stopped' | null;
  /** What was running when it stopped, for the stopped line. */
  was: readonly Capture[];
}

export type NoticeEvent = { type: 'capture'; capture: readonly Capture[] } | { type: 'dismiss' } | { type: 'expire' };

export const NOTICE_IDLE: NoticeState = { capture: [], acknowledged: [], phase: null, was: [] };

/** The same set of captures, in one order, so an unchanged set never re-shows anything. */
export function sameCapture(a: readonly Capture[], b: readonly Capture[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

export function noticeStep(s: NoticeState, e: NoticeEvent): NoticeState {
  if (e.type === 'dismiss') return s.phase === 'banner' ? { ...s, acknowledged: s.capture, phase: null } : { ...s, phase: null };
  if (e.type === 'expire') return s.phase === 'stopped' ? { ...s, phase: null } : s;
  if (sameCapture(s.capture, e.capture)) return s;
  if (e.capture.length === 0) {
    return { capture: [], acknowledged: [], phase: s.capture.length ? 'stopped' : s.phase, was: s.capture.length ? s.capture : s.was };
  }
  const fresh = e.capture.some((x) => !s.acknowledged.includes(x));
  return { ...s, capture: e.capture, phase: fresh ? 'banner' : s.phase === 'stopped' ? null : s.phase };
}

/** What a session is capturing right now, from its two switches (a show's live transcript runs only during a take). */
export function captureOf(recording: boolean, transcript = false): Capture[] {
  if (!recording) return [];
  return transcript ? ['recording', 'transcript'] : ['recording'];
}
