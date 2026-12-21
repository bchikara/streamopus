/**
 * How many people may change one edit at the same time (tracker
 * collab-coedit-load-test; numbers in config/plans.ts `editorsPerEdit`,
 * measured in docs/COEDIT_LOAD.md). Pure: the edit room
 * (socket/handlers/editRoomHandlers.ts) and the save (controllers/
 * editController.ts, through services/editSeats.ts) apply these rules.
 *
 * A seat is per person, not per tab: a second tab of someone editing is
 * never refused. Anyone past the cap opens the edit view-only with one calm
 * line and gets a seat when one frees (the room says `edit:seat-free` and
 * waiting tabs join again; first come, first served). Viewers never take a
 * seat. Two people arriving at the very same moment at one seat short may
 * both get in (the same accepted race as meetings, services/billing/meetingSeats.ts).
 *
 * Pattern: Google Docs and Figma open a file past its editor limit view-only
 * with a one-line notice instead of refusing it; nothing blocks the screen.
 */

/** Holders of a seat now: the account ids of the tabs in the room that hold one. */
export function seatHolders(rows: ReadonlyArray<{ userId?: string; seat?: boolean }>): Set<string> {
  return new Set(rows.filter((r) => r.seat && r.userId).map((r) => r.userId as string));
}

/**
 * Whether this person gets a seat on joining. `cap` null = no limit (USAGE_ENFORCE off).
 * Someone who already holds one in another tab keeps it.
 */
export function takesSeat(cap: number | null, holders: ReadonlySet<string>, userId: string): boolean {
  if (cap === null || holders.has(userId)) return true;
  return holders.size < cap;
}

/**
 * Whether a save by this person may be stored: they hold a seat, or the seats
 * are not all taken (a save from a tab that has no room socket, such as a
 * page that lost its socket for a moment, is let through while there is room).
 */
export function saveAllowed(cap: number | null, holders: ReadonlySet<string>, userId: string): boolean {
  return takesSeat(cap, holders, userId);
}

/** The line a person past the cap sees (the editor's one-line status). */
export function fullLine(cap: number): string {
  return `${cap} people are editing, the most at once. You can edit when one leaves.`;
}

/** The answer to a save refused at the cap. */
export const SAVE_FULL_MESSAGE = 'This edit already has the most people editing at once. Your change was not saved; you can edit as soon as someone leaves.';
