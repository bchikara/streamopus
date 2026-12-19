'use client';

import type { MouseEvent } from 'react';

/**
 * "Skip to content" (WCAG 2.4.1): the first Tab stop on every page. Hidden
 * until focused. Jumps to the page's <main> landmark, so pages do not need a
 * shared id; the target is made focusable for the jump only.
 */
export function SkipLink() {
  const jump = (e: MouseEvent<HTMLAnchorElement>) => {
    const main = document.querySelector<HTMLElement>('main');
    if (!main) return;
    e.preventDefault();
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus();
  };
  return <a href="#main" onClick={jump} className="cue-skip-link">Skip to content</a>;
}
