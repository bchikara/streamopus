'use client';

import { useCallback, useEffect, useState } from 'react';
import { RECORD_ORIGINAL_KEY, readRecordOriginal } from '@/lib/video/cameraEffects';

/**
 * "Record my original camera": the local recording keeps the camera without
 * the background effect, for editors who want clean footage (Riverside records
 * each person's raw camera locally). Off by default: the recording matches what
 * people saw. Remembered on this computer.
 */
const EVENT = 'cue:record-original-camera-changed';

function read(): boolean {
  try { return readRecordOriginal(localStorage); } catch { return false; }
}

export function useRecordOriginalCamera(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(read());
    const sync = () => setOn(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  const set = useCallback((v: boolean) => {
    try { localStorage.setItem(RECORD_ORIGINAL_KEY, String(v)); } catch { /* this tab only */ }
    setOn(v);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
