'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { measureVideoTurn, serverVideoTurn, subscribeVideoTurn, videoTurn, type VideoTurn } from './videoTurn';

/** This browser's video curve (videoTurn.ts), measured on first use; re-renders when the measurement lands. */
export function useVideoTurn(): VideoTurn {
  useEffect(() => { void measureVideoTurn(); }, []);
  return useSyncExternalStore(subscribeVideoTurn, videoTurn, () => serverVideoTurn);
}
