'use client';

import { useSyncExternalStore } from 'react';
import { breakoutAwayOf, subscribeBreakoutAway } from '@/lib/studio/breakoutAway';

const NONE: ReadonlyMap<string, string> = new Map();

/** userId -> breakout room name for the people away from the main room (crew only; empty otherwise). */
export function useBreakoutAway(sessionId: string): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribeBreakoutAway, () => breakoutAwayOf(sessionId), () => NONE);
}
