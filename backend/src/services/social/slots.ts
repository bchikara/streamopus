import { canonicalTimeZone, wallToUtc, zonedParts } from './zonedTime';

/**
 * Queue posting times ("Tue/Thu 9:00"), Buffer's and Typefully's queue:
 * a weekly list of times in the workspace's time zone. "Add to queue" takes
 * the first time from now on that no waiting post of the workspace already
 * holds. Pure (no database), so the checks can pin DST and edge cases.
 */

export interface Slot { day: number; minute: number }

export const MAX_SLOTS = 42;
/** How far ahead the queue looks for a free time. */
export const LOOK_AHEAD_DAYS = 120;
/** A slot closer than this is skipped (there would be no time to edit or cancel). */
export const MIN_LEAD_MS = 2 * 60_000;
/** Two posts closer than this count as the same slot. */
const SAME_SLOT_MS = 60_000;

export type SlotsChecked = { ok: true; slots: Slot[]; timeZone: string } | { ok: false; error: string };

/** Times in a weekly list: each a weekday (0 = Sunday) and minute of the day; sorted, no repeats. */
export function checkSlots(raw: unknown, tz: unknown): SlotsChecked {
  const zone = canonicalTimeZone(tz);
  if (!zone) return { ok: false, error: 'Pick a time zone.' };
  if (!Array.isArray(raw)) return { ok: false, error: 'Posting times are missing.' };
  if (raw.length > MAX_SLOTS) return { ok: false, error: `Keep it to ${MAX_SLOTS} posting times a week.` };
  const seen = new Set<number>();
  const slots: Slot[] = [];
  for (const s of raw) {
    const x = (s && typeof s === 'object' ? s : {}) as { day?: unknown; minute?: unknown };
    const day = Number(x.day);
    const minute = Number(x.minute);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(minute) || minute < 0 || minute >= 1440) return { ok: false, error: 'One of the posting times is not a day and time.' };
    const key = day * 1440 + minute;
    if (seen.has(key)) continue;
    seen.add(key);
    slots.push({ day, minute });
  }
  slots.sort((a, b) => a.day * 1440 + a.minute - (b.day * 1440 + b.minute));
  return { ok: true, slots, timeZone: zone };
}

/** Every slot instant from `now` for `days` days, in order. */
export function upcomingSlots(slots: Slot[], tz: string, now: number, days = LOOK_AHEAD_DAYS): number[] {
  if (!slots.length) return [];
  const out: number[] = [];
  const start = zonedParts(now, tz);
  // Walk calendar days in the zone: noon UTC of each date avoids landing on the wrong date near midnight.
  const base = Date.UTC(start.year, start.month - 1, start.day, 12);
  for (let i = 0; i <= days; i++) {
    const d = new Date(base + i * 86_400_000);
    const weekday = d.getUTCDay();
    for (const s of slots) {
      if (s.day !== weekday) continue;
      const at = wallToUtc({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: Math.floor(s.minute / 60), minute: s.minute % 60 }, tz);
      if (at >= now + MIN_LEAD_MS) out.push(at);
    }
  }
  return out.sort((a, b) => a - b);
}

/** The first slot no waiting post holds; null when the list is empty or full for the look-ahead. */
export function nextFreeSlot(slots: Slot[], tz: string, now: number, taken: number[]): number | null {
  const held = [...taken].sort((a, b) => a - b);
  for (const at of upcomingSlots(slots, tz, now)) {
    if (!held.some((t) => Math.abs(t - at) < SAME_SLOT_MS)) return at;
  }
  return null;
}

/** "Tue 9:00" for a slot, for logs and errors. */
export function slotLabel(s: Slot): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return `${days[s.day]} ${Math.floor(s.minute / 60)}:${String(s.minute % 60).padStart(2, '0')}`;
}
