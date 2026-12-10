'use client';

import { useEffect, useState } from 'react';
import { apiUrl } from './api';

/**
 * The replay's captions as a same-origin blob URL for a `<track default>`
 * (docs/ACCESSIBILITY.md: captions on by default when there are any). The
 * file comes from the API (`/watch/:token/captions.vtt`, the .vtt exported
 * with the replay); a cross-origin <track> would need CORS on the video too,
 * which the signed storage link does not give. Null when there are none.
 */
export function useReplayCaptions(token: string): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    void fetch(apiUrl(`/api/webinars/watch/${token}/captions.vtt`))
      .then(async (r) => (r.ok ? r.text() : null))
      .then((text) => {
        if (gone || !text || !text.startsWith('WEBVTT')) return;
        url = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
        setSrc(url);
      })
      .catch(() => undefined);
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [token]);
  return src;
}
