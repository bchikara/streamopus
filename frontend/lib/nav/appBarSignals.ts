'use client';

import { useSyncExternalStore } from 'react';

/**
 * How the account menu reaches the app bar's panels on phones. Below md the
 * Getting started launcher and What's new have no button of their own in the
 * bar (components/tape/app/AppBar.tsx); their rows in the account menu open
 * the same panels with these events, and read What's new's state from here.
 */

export const CHECKLIST_OPEN_EVENT = 'cue:checklist-open';
export const WHATS_NEW_OPEN_EVENT = 'cue:whats-new-open';

export function openChecklist(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHECKLIST_OPEN_EVENT));
}

export function openWhatsNew(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WHATS_NEW_OPEN_EVENT));
}

export interface WhatsNewSignal { shown: boolean; unread: number }

const NONE: WhatsNewSignal = { shown: false, unread: 0 };
let current: WhatsNewSignal = NONE;
const listeners = new Set<() => void>();

/** Set by the What's new button: whether it shows (it hides with no entries) and how many are unread. */
export function setWhatsNewSignal(next: WhatsNewSignal): void {
  if (next.shown === current.shown && next.unread === current.unread) return;
  current = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useWhatsNewSignal(): WhatsNewSignal {
  return useSyncExternalStore(subscribe, () => current, () => NONE);
}
