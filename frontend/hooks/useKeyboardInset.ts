'use client';

import { useEffect, useState } from 'react';

/**
 * How many pixels of the bottom of the screen the on-screen keyboard covers.
 * iOS Safari and Android Chrome (resizes-visual) shrink only the visual
 * viewport when the keyboard opens, so a `position: fixed; bottom: 0` sheet
 * stays under the keyboard and its composer is hidden. Lifting the sheet by
 * this amount keeps the input in view (the WhatsApp/Meet mobile web pattern).
 * Zero on desktop and whenever no keyboard is open.
 */
export function useKeyboardInset(enabled = true): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!enabled || !vv) { setInset(0); return; }
    const update = () => {
      const covered = window.innerHeight - vv.height - vv.offsetTop;
      // Pinch zoom also shrinks the visual viewport; a keyboard is always taller than this.
      setInset(covered > 80 ? Math.round(covered) : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, [enabled]);
  return inset;
}
