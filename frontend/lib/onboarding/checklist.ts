import type { Answers } from './defaults';

/**
 * The Getting started list on home: each item ticks itself from what the
 * server says the account has done (GET /api/onboarding `facts`). Pure, for
 * __checks__/onboarding.check.mjs.
 */

export interface Facts { take: boolean; guest: boolean; edit: boolean; clip: boolean; live: boolean; scheduled: boolean }
export type ItemId = 'test' | 'guest' | 'edit' | 'clip' | 'air';
/** What the item's button does: a home action, or a page. */
export type ItemAction = { kind: 'record' } | { kind: 'invite' } | { kind: 'goLive' } | { kind: 'link'; href: string };
export interface Item { id: ItemId; title: string; body: string; done: boolean; cta: string; action: ItemAction }

export interface OnboardingState {
  ask: boolean;
  newAccount: boolean;
  answers: Answers | null;
  skipped: boolean;
  checklistDismissed: boolean;
  facts: Facts;
}

function airItem(a: Answers | null, f: Facts): Item {
  const done = f.live || f.scheduled;
  if (a?.making === 'live') {
    return { id: 'air', title: 'Go live', body: 'Pick a setup and stream to YouTube, Twitch or anywhere with a stream key.', done, cta: 'Go live', action: { kind: 'goLive' } };
  }
  if (a && a.making !== 'webinar' && a.making !== 'video') {
    return { id: 'air', title: 'Schedule a session', body: 'Pick a time. Guests get the link, a calendar invite and reminders.', done, cta: 'Book a session', action: { kind: 'link', href: '/dashboard/schedule?book=1' } };
  }
  return { id: 'air', title: 'Go live or schedule', body: 'Stream now with a setup, or book a time and send the link.', done, cta: 'Book a session', action: { kind: 'link', href: '/dashboard/schedule?book=1' } };
}

export function checklistFor(a: Answers | null, f: Facts): Item[] {
  const items: Item[] = [
    { id: 'test', title: 'Record a test take', body: 'Thirty seconds is enough. The green room checks your camera and mic before you start.', done: f.take, cta: 'Record a test', action: { kind: 'record' } },
  ];
  if (a?.company !== 'solo') {
    items.push({ id: 'guest', title: 'Invite a guest', body: 'Send one link. Guests join from the browser, no account needed. This ticks when your first guest joins or is invited to a booking.', done: f.guest, cta: 'Copy a guest link', action: { kind: 'invite' } });
  }
  items.push({ id: 'edit', title: 'Make an edit', body: 'Open a take in your Library, trim it by its words and export it.', done: f.edit, cta: 'Open Library', action: { kind: 'link', href: '/dashboard/library' } });
  if (a?.making !== 'meetings') {
    items.push({ id: 'clip', title: 'Make a clip', body: 'Cut a short, vertical moment from a take, ready to post.', done: f.clip, cta: 'Open Library', action: { kind: 'link', href: '/dashboard/library' } });
  }
  items.push(airItem(a, f));
  return items;
}

/** Shown until every item is done or it is dismissed; an account from before onboarding only sees it while it has no takes. */
export function showChecklist(s: OnboardingState | null | undefined): boolean {
  if (!s || s.checklistDismissed) return false;
  if (!s.newAccount && s.facts.take) return false;
  return checklistFor(s.answers, s.facts).some((i) => !i.done);
}

/** The first item not done: the one with the main button. */
export function nextItem(items: Item[]): ItemId | undefined {
  return items.find((i) => !i.done)?.id;
}
