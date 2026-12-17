'use client';

import { useEffect } from 'react';
import { safeIcon, type WhiteLabelLook } from '@/lib/whiteLabel/look';
import { apiUrl } from '../webinar/api';

/**
 * White label on a public page (adv-white-label; Vimeo's and Wistia's player
 * branding, Livestorm's "Remove Livestorm branding"): the tab shows the
 * workspace's name and icon instead of Cue's. Draws nothing; with no white
 * label it leaves the page's own title and Cue's icon alone.
 */
export function WhiteLabelHead({ look, title }: { look?: WhiteLabelLook | null; title?: string }) {
  const name = look?.name ?? '';
  const icon = safeIcon(look?.favicon);
  useEffect(() => {
    if (!name) return;
    document.title = title ? `${title} | ${name}` : name;
  }, [name, title]);
  useEffect(() => {
    if (!name) return;
    document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]').forEach((l) => l.remove());
    if (!icon) return;
    const link = document.createElement('link');
    link.rel = 'icon';
    link.href = apiUrl(icon);
    link.dataset.whiteLabel = '1';
    document.head.appendChild(link);
    return () => { link.remove(); };
  }, [name, icon]);
  return null;
}
