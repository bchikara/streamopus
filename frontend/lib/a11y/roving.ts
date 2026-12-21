import type { KeyboardEvent } from 'react';

/**
 * Arrow-key movement inside a tab list, menu, toolbar or radio group (WAI-ARIA
 * APG "roving tabindex"): the group is one Tab stop, arrows move between its
 * items, Home and End jump to the ends. Put it on the container's onKeyDown and
 * give the chosen item tabIndex 0, the rest -1.
 *
 * `activate` clicks the item it lands on (tabs and radio groups select on
 * focus); menus leave it off and act on Enter.
 */
export function rovingKeyDown(
  e: KeyboardEvent<HTMLElement>,
  selector: string,
  { activate = false, orientation = 'horizontal' }: { activate?: boolean; orientation?: 'horizontal' | 'vertical' | 'both' } = {},
): void {
  const prev = orientation === 'vertical' ? ['ArrowUp'] : orientation === 'both' ? ['ArrowUp', 'ArrowLeft'] : ['ArrowLeft'];
  const next = orientation === 'vertical' ? ['ArrowDown'] : orientation === 'both' ? ['ArrowDown', 'ArrowRight'] : ['ArrowRight'];
  const step = prev.includes(e.key) ? -1 : next.includes(e.key) ? 1 : 0;
  if (!step && e.key !== 'Home' && e.key !== 'End') return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector))
    .filter((n) => !n.hasAttribute('disabled') && n.getAttribute('aria-disabled') !== 'true' && n.getClientRects().length > 0);
  if (items.length === 0) return;
  const at = items.findIndex((n) => n === document.activeElement || n.contains(document.activeElement));
  let to: number;
  if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = items.length - 1;
  else to = at < 0 ? 0 : (at + step + items.length) % items.length;
  e.preventDefault();
  items[to].focus();
  if (activate) items[to].click();
}
