import type { Answers } from './defaults';

/**
 * Getting started: four items that tick themselves from what the server says
 * the account has done (GET /api/onboarding `facts`), opened only from the
 * launcher in the app bar (components/tape/onboarding/ChecklistLauncher.tsx).
 * Research (reports/Free tools strategy for creator SaaS.md section 4): about
 * four steps, and a list the person opens completes at 67% against 31% for
 * one that opens itself (Chameleon), so it never opens on page load.
 * Pure, for __checks__/onboarding.check.mjs.
 */

export interface Facts { take: boolean; guest: boolean; edit: boolean; clip: boolean; live: boolean; scheduled: boolean; clips?: boolean; posted?: boolean }
export type ItemId = 'take' | 'clips' | 'post' | 'guest';
/** What the item's button does: a home action, or a page. */
export type ItemAction = { kind: 'record' } | { kind: 'invite' } | { kind: 'link'; href: string };
export interface Item { id: ItemId; title: string; body: string; done: boolean; cta: string; action: ItemAction }

export interface OnboardingState {
  ask: boolean;
  newAccount: boolean;
  answers: Answers | null;
  skipped: boolean;
  checklistDismissed: boolean;
  facts: Facts;
}

/** The four items, in order. The answers no longer change the list: one short list everyone can finish. */
export function checklistFor(_a: Answers | null, f: Facts): Item[] {
  return [
    { id: 'take', title: 'Record or upload', body: 'Record a take, or drop in a video or audio file you already have.', done: f.take, cta: 'Add a file', action: { kind: 'link', href: '/dashboard/tools?drop=1' } },
    { id: 'clips', title: 'Get clips', body: 'Cue finds the best moments by itself once the transcript is done.', done: Boolean(f.clips ?? f.clip), cta: 'Make clips', action: { kind: 'link', href: '/dashboard/tools?tool=clips' } },
    { id: 'post', title: 'Publish one post', body: 'Send a clip to YouTube, TikTok, Instagram, LinkedIn or X, now or later.', done: Boolean(f.posted), cta: 'Open Publish', action: { kind: 'link', href: '/dashboard/publish' } },
    { id: 'guest', title: 'Invite a guest', body: 'One link. Guests join from the browser, no account needed.', done: f.guest, cta: 'Copy a guest link', action: { kind: 'invite' } },
  ];
}

/** "2 of 4": what the launcher shows. */
export function progressOf(items: Item[]): { done: number; total: number } {
  return { done: items.filter((i) => i.done).length, total: items.length };
}

/** The launcher is in the app bar until the list is dismissed or every item is done. It never opens by itself. */
export function showChecklist(s: OnboardingState | null | undefined): boolean {
  if (!s || s.checklistDismissed) return false;
  return checklistFor(s.answers, s.facts).some((i) => !i.done);
}

/** The first item not done: the one with the main button. */
export function nextItem(items: Item[]): ItemId | undefined {
  return items.find((i) => !i.done)?.id;
}
