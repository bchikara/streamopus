/**
 * What closing an empty or host-less studio does to its session (pure; used by
 * services/sessionIdle.ts).
 *
 * A host who opens the studio of a show booked days ahead (to check the
 * camera, try a scene, run a rehearsal) and leaves has not held the show. The
 * session stays booked: its registration page, reminders, invites and Today
 * list carry on. Only a visit that went on air (a stream ran) or recorded a
 * real take ends it, as does any visit once the booked start has come.
 * Riverside, StreamYard and Zoom work the same way: entering a scheduled room
 * early is a test, never the event itself.
 */
export type IdleClose = 'end' | 'keep-booked';

export function idleClose(o: { scheduledStart: number | null; now: number; onAir: boolean }): IdleClose {
  if (o.onAir) return 'end';
  if (o.scheduledStart !== null && o.scheduledStart > o.now) return 'keep-booked';
  return 'end';
}

/**
 * Is a booked show over? By the clock once its slot has passed, or when it was
 * ended after it really went on air or after its start had come. An 'ended'
 * status left by a test visit days before the start (sessions closed that way
 * before idleClose existed) does not end it.
 */
export function showOver(o: { status: string; slotStart: number; slotEnd: number; now: number; wentOnAir: boolean }): boolean {
  if (o.now >= o.slotEnd) return true;
  return o.status === 'ended' && (o.wentOnAir || o.now >= o.slotStart);
}
