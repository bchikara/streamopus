'use client';

import { useEffect, useState } from 'react';

/**
 * True when this viewer asked for less motion: the system setting
 * (`prefers-reduced-motion: reduce`) or Settings > Accessibility > Reduce
 * motion (the `reduce-motion` class on <html>, lib/prefs/motion.ts). For
 * motion CSS cannot stop by itself (a stinger video, a timed swap). The stream
 * output never reads this: it is rendered for viewers, not for this person.
 */
export function useCalmMotion(): boolean {
  const [calm, setCalm] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const html = document.documentElement;
    const sync = () => setCalm(q.matches || html.classList.contains('reduce-motion'));
    sync();
    q.addEventListener('change', sync);
    const watch = new MutationObserver(sync);
    watch.observe(html, { attributes: true, attributeFilter: ['class'] });
    return () => { q.removeEventListener('change', sync); watch.disconnect(); };
  }, []);
  return calm;
}
