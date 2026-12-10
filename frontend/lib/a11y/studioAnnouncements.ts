/**
 * What a screen reader hears when the studio changes state (WCAG 4.1.3 Status
 * Messages, docs/ACCESSIBILITY.md). Only the moments that matter are said,
 * once each: recording started, paused or stopped; on air or off air; someone
 * joined or left; your upload is saved or failed. The ticking clocks on screen
 * are timers and stay silent (Meet and Zoom announce "Recording started", not
 * every second of it).
 */

export interface StudioMoment {
  recording: boolean;
  paused: boolean;
  live: boolean;
  /** Platform names while live (crew only), for "On air on YouTube". */
  platforms: readonly string[];
  /** Everyone else in the room: id to name. */
  people: ReadonlyMap<string, string>;
  /** Your own recording's upload after a take. */
  upload: 'none' | 'uploading' | 'saved' | 'failed';
}

function recordingChange(a: StudioMoment, b: StudioMoment): string | null {
  if (!a.recording && b.recording) return 'Recording started';
  if (a.recording && !b.recording) return 'Recording stopped';
  if (b.recording && !a.paused && b.paused) return 'Recording paused';
  if (b.recording && a.paused && !b.paused) return 'Recording resumed';
  return null;
}

function liveChange(a: StudioMoment, b: StudioMoment): string | null {
  if (!a.live && b.live) return b.platforms.length ? `On air on ${b.platforms.join(', ')}` : 'On air';
  if (a.live && !b.live) return 'Off air. The stream has ended';
  return null;
}

function uploadChange(a: StudioMoment, b: StudioMoment): string | null {
  if (a.upload === b.upload) return null;
  if (b.upload === 'uploading' && a.upload === 'none') return 'Uploading your recording. Keep this tab open';
  if (b.upload === 'saved') return 'Your recording is saved. Safe to close';
  if (b.upload === 'failed') return 'Part of your recording did not upload. Keep this tab open';
  return null;
}

function peopleChange(a: StudioMoment, b: StudioMoment): string[] {
  const out: string[] = [];
  const joined = [...b.people].filter(([id]) => !a.people.has(id)).map(([, n]) => n);
  const left = [...a.people].filter(([id]) => !b.people.has(id)).map(([, n]) => n);
  // A room filling at once (the host arrives to five people) is one line, not five.
  if (joined.length > 3) out.push(`${joined.length} people joined`);
  else for (const n of joined) out.push(`${n} joined`);
  if (left.length > 3) out.push(`${left.length} people left`);
  else for (const n of left) out.push(`${n} left`);
  return out;
}

/** The lines to say for a change from `a` to `b`, in order; none when nothing that matters changed. */
export function studioAnnouncements(a: StudioMoment, b: StudioMoment): string[] {
  const lines = [recordingChange(a, b), liveChange(a, b), uploadChange(a, b)].filter((x): x is string => Boolean(x));
  return [...lines, ...peopleChange(a, b)];
}
