'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether a modal dialog or sheet is open anywhere on the page, so floating
 * status (the upload tray, toasts, the offline pill) can step out of its way
 * instead of covering the dialog's buttons. Material's layer rule, and what
 * Google Drive and Dropbox do on phones: the sheet owns the screen while it is
 * open; the upload progress waits underneath and comes back when it closes.
 *
 * Reads the page itself (any visible `aria-modal` dialog or open `<dialog>`),
 * so every dialog counts without having to register. One observer for all
 * callers, checked at most once a frame, and only while something listens.
 */

const MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], dialog[open]';

let open = false;
let observer: MutationObserver | null = null;
let frame = 0;
const listeners = new Set<() => void>();

const shown = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]');

function measure(): void {
  frame = 0;
  const next = Array.from(document.querySelectorAll(MODAL)).some(shown);
  if (next === open) return;
  open = next;
  listeners.forEach((l) => l());
}

function schedule(): void {
  if (!frame) frame = window.requestAnimationFrame(measure);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer) {
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'role', 'open', 'hidden', 'aria-hidden'] });
    measure();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    observer?.disconnect();
    observer = null;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    open = false;
  };
}

const noop = () => () => {};
const read = () => open;
const never = () => false;

/** True while a modal dialog or sheet is open. Pass `enabled: false` to skip watching (nothing floating to move). */
export function useModalOpen(enabled = true): boolean {
  return useSyncExternalStore(enabled ? subscribe : noop, enabled ? read : never, never);
}
