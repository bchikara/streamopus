'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Keyboard behaviour for anything that opens over the page: dialogs, sheets,
 * menus and popovers (WAI-ARIA APG dialog and menu-button patterns).
 *
 * - moves focus inside when it opens (the first field or button, or the panel)
 * - Escape closes it (only the top-most open scope reacts, so a menu inside a
 *   dialog closes first)
 * - Tab and Shift+Tab stay inside while `trap` is on (dialogs; menus and
 *   popovers that should let Tab leave pass `trap: false`)
 * - focus goes back to what opened it when it closes
 *
 * `onClose` is read through a ref, so passing an inline function does not
 * re-run the effect and steal focus on every render.
 */

export const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

type Scope = { el: () => HTMLElement | null; close: () => void; trap: boolean };
const stack: Scope[] = [];

/** Tab stops inside `root`: visible, and not taken out of the tab order (a listbox's option buttons carry tabindex="-1"). */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((n) => n.tabIndex >= 0 && (n.offsetParent !== null || n.getClientRects().length > 0));
}

function onKey(e: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  const root = top?.el();
  if (!top || !root) return;
  if (e.key === 'Escape') {
    // A field that handles Escape itself (cancel a rename, clear a search) marks it handled first.
    if (e.defaultPrevented) return;
    e.stopPropagation();
    e.preventDefault();
    top.close();
    return;
  }
  if (e.key !== 'Tab' || !top.trap) return;
  const items = focusables(root);
  if (items.length === 0) { e.preventDefault(); root.focus(); return; }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !root.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !root.contains(active))) { e.preventDefault(); first.focus(); }
}

function push(s: Scope): void {
  if (stack.length === 0) document.addEventListener('keydown', onKey);
  stack.push(s);
}

function pop(s: Scope): void {
  const i = stack.indexOf(s);
  if (i >= 0) stack.splice(i, 1);
  if (stack.length === 0) document.removeEventListener('keydown', onKey);
}

export interface FocusScopeOptions {
  /** Keep Tab inside (dialogs). Menus and popovers usually pass false. */
  trap?: boolean;
  /** Move focus inside on open. Off for popovers that open on hover. */
  autoFocus?: boolean;
  /** Put focus back on the opener when it closes. */
  restore?: boolean;
  /** Close when Tab moves focus out (default: on for menus and popovers, off for dialogs). */
  closeOnBlur?: boolean;
}

export function useFocusScope<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onClose: () => void,
  { trap = true, autoFocus = true, restore = true, closeOnBlur = !trap }: FocusScopeOptions = {},
) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scope: Scope = { el: () => ref.current, close: () => close.current(), trap };
    push(scope);
    const root = ref.current;
    if (autoFocus && root && !root.contains(document.activeElement)) {
      const target = root.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(root)[0] ?? root;
      if (target === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
    // A menu or popover (no trap) closes when Tab moves focus out of it.
    const left = (e: FocusEvent) => {
      const to = e.relatedTarget;
      if (to instanceof Node && !root?.contains(to) && !(opener?.contains(to) ?? false)) close.current();
    };
    if (closeOnBlur) root?.addEventListener('focusout', left);
    return () => {
      if (closeOnBlur) root?.removeEventListener('focusout', left);
      pop(scope);
      // Only pull focus back when it was inside (or fell to <body> as the panel unmounted);
      // a click that moved focus somewhere else on purpose keeps it there.
      const active = document.activeElement;
      const lost = !active || active === document.body || (root?.contains(active) ?? false);
      if (restore && lost && opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, trap, autoFocus, restore, closeOnBlur]);

  return ref;
}

/**
 * Focus an element when `cond` turns true again, e.g. the "Delete" button after
 * an inline "Delete for good? / Keep it" confirm is cancelled, since the
 * original button was unmounted while the confirm showed.
 */
export function useFocusWhen<T extends HTMLElement = HTMLButtonElement>(cond: boolean) {
  const ref = useRef<T>(null);
  const was = useRef(cond);
  useEffect(() => {
    if (cond && !was.current) ref.current?.focus({ preventScroll: true });
    was.current = cond;
  }, [cond]);
  return ref;
}
