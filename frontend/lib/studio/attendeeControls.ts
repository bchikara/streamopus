/**
 * The studio side of rehearsal and the attendee controls (backend
 * utils/rehearsal.ts and utils/attendeeControls.ts hold the rules the server
 * applies). Pure, so lib/studio/__checks__/attendee-controls.check.mjs runs it
 * with nothing started.
 *
 * References: Zoom Webinar's practice session ("only panelists can see the
 * webinar until you start it"), StreamYard's backstage, Zoom's raised-hand
 * list ordered by time, Meet's "Mute all" with "Turn off: let people unmute
 * themselves", Zoom's "Spotlight for everyone", Zoom's "Make host / allow to
 * share" on a participant row.
 */

export interface Rehearsal { on: boolean; record: boolean; since: number }

export type StudioRole = 'host' | 'producer' | 'guest';

/** The one line everyone reads during a rehearsal; nothing when there is none. */
export function rehearsalLine(r: Rehearsal | null | undefined, role: StudioRole): { title: string; detail: string } | null {
  if (!r?.on) return null;
  const detail = r.record
    ? 'Nothing is streamed. Takes are saved as rehearsal takes.'
    : role === 'guest' ? 'Nobody outside this room sees or hears you.' : 'Nothing is streamed or recorded.';
  return { title: 'Rehearsal · not live', detail };
}

/** People slots in the stream: the spotlit person alone, or everyone in their seats. */
export function spotlightOrder(order: readonly string[], spotlight: string | null | undefined): string[] {
  return spotlight && order.includes(spotlight) ? [spotlight] : [...order];
}

export interface HandRow { userId: string; name: string; position: number; onStage: boolean }

/** The queue as shown: first up first, only people still in the room, numbered from 1. */
export function handRows(hands: ReadonlyArray<{ userId: string; at: number }>, names: ReadonlyMap<string, string>, stage: readonly string[]): HandRow[] {
  return [...hands]
    .filter((h) => names.has(h.userId))
    .sort((a, b) => a.at - b.at || a.userId.localeCompare(b.userId))
    .map((h, i) => ({ userId: h.userId, name: names.get(h.userId) ?? 'Guest', position: i + 1, onStage: stage.includes(h.userId) }));
}

export type PersonAction = 'bring-on' | 'backstage' | 'spotlight' | 'clear-spotlight' | 'make-presenter' | 'remove-presenter' | 'lower-hand';

export interface PersonItem { action: PersonAction; label: string; hint?: string }

/**
 * The per-person controls the host or a producer gets on a tile menu and in
 * People. Guests get none. Backstage and presenter only apply to guests;
 * anyone on stage (the host too) can be spotlit.
 */
export function personItems(i: {
  viewer: StudioRole; targetRole: StudioRole; onStage: boolean; spotlit: boolean; presenter: boolean; handUp: boolean; live: boolean;
}): PersonItem[] {
  if (i.viewer === 'guest' || i.targetRole === 'producer') return [];
  const items: PersonItem[] = [];
  const guest = i.targetRole === 'guest';
  if (guest && !i.onStage) items.push({ action: 'bring-on', label: 'Bring on stage' });
  if (guest && i.onStage) items.push({ action: 'backstage', label: 'Send backstage', hint: i.live ? 'Off the stream at once. You can still talk to them privately.' : 'They can still hear the stage and talk to the crew privately.' });
  if (i.onStage) items.push(i.spotlit ? { action: 'clear-spotlight', label: 'Clear spotlight' } : { action: 'spotlight', label: 'Spotlight', hint: 'The stream shows only them until you clear it.' });
  if (guest) items.push(i.presenter ? { action: 'remove-presenter', label: 'Remove presenter' } : { action: 'make-presenter', label: 'Make presenter', hint: 'Lets them share their screen.' });
  if (i.handUp) items.push({ action: 'lower-hand', label: 'Lower hand' });
  return items;
}

/** The socket event and payload each action sends (server: socket/handlers/attendeeHandlers.ts, stageHandlers.ts). */
export function actionEvent(action: PersonAction, userId: string): { event: string; payload: Record<string, unknown> } {
  switch (action) {
    case 'bring-on': return { event: 'hand:bring-on', payload: { userId } };
    case 'backstage': return { event: 'stage:set', payload: { userId, on: false } };
    case 'spotlight': return { event: 'spotlight:set', payload: { userId } };
    case 'clear-spotlight': return { event: 'spotlight:set', payload: { userId: null } };
    case 'make-presenter': return { event: 'presenter:set', payload: { userId, on: true } };
    case 'remove-presenter': return { event: 'presenter:set', payload: { userId, on: false } };
    case 'lower-hand': return { event: 'hand:lower', payload: { userId } };
  }
}

/**
 * Keeps a person's own hand button in step with the server's queue. Acts only
 * when the server's answer changes (the host lowered it, or a reload found it
 * still up), so a click that the server has not seen yet is never undone.
 */
export function handSyncStep(prevServer: boolean | undefined, server: boolean, local: boolean): 'toggle' | 'none' {
  if (prevServer === server) return 'none';
  return server !== local ? 'toggle' : 'none';
}
