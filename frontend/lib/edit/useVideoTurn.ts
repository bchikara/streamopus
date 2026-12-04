'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { knownKind, kindOfSource, measureVideoTurn, subscribeVideoTurn, videoTurn, videoTurnVersion, type TurnKind, type VideoTurn } from './videoTurn';

/**
 * This browser's curve for the video at `src` (videoTurn.ts): the source's kind is read and that kind measured on first
 * use; re-renders when either lands. Without a source yet (or before its kind is read), the H.264 curve.
 */
export function useVideoTurn(src: string | null | undefined): { turn: VideoTurn; kind: TurnKind } {
  useEffect(() => {
    if (!src) { void measureVideoTurn('h264'); return; }
    void kindOfSource(src).then((k) => measureVideoTurn(k));
  }, [src]);
  useSyncExternalStore(subscribeVideoTurn, videoTurnVersion, () => 0);
  const kind = (src && knownKind(src)) || 'h264';
  return { turn: videoTurn(kind), kind };
}
