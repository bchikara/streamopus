'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { covers, type AutoFrameInfo } from '@/lib/clips/autoFrame';
import type { Range } from '@/lib/clips/adjust';

/**
 * The face-tracked crop path of a clip for the review preview (POST /api/clips/:id/auto-frame),
 * asked for while Auto-frame faces is on and the range shown is outside what was looked at. The
 * server keeps the faces it found on the clip, so Keep cuts exactly this path.
 */

/** Wait after the last trim before looking again: a drag of an edge asks once. */
const ASK_DELAY_MS = 600;

export function useAutoFrame(clipId: string, on: boolean, range: Range): { info: AutoFrameInfo | null; busy: boolean } {
  const [info, setInfo] = useState<AutoFrameInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef('');

  useEffect(() => { setInfo(null); asked.current = ''; }, [clipId]);

  useEffect(() => {
    if (!on || !(range.endSec > range.startSec) || covers(info, range)) return;
    const key = `${clipId}:${range.startSec}:${range.endSec}`;
    if (asked.current === key) return;
    let live = true;
    const timer = window.setTimeout(() => {
      asked.current = key;
      setBusy(true);
      void api.post(`/api/clips/${clipId}/auto-frame`, { startSec: range.startSec, endSec: range.endSec })
        .then((r) => {
          const body = r as { success?: boolean; autoFrame?: AutoFrameInfo };
          if (live && body.success && body.autoFrame) setInfo(body.autoFrame);
        })
        .catch((error: unknown) => logger.warn('Auto-frame path not loaded', { clipId, error: String(error) }))
        .finally(() => { if (live) setBusy(false); });
    }, ASK_DELAY_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [clipId, on, range, info]);

  return { info, busy };
}
