'use client';

import { useCallback } from 'react';
import { scenesWithScreen } from '@/lib/stage/noShare';
import type { LiveScene } from '@/lib/studio/routing';
import type { useSceneSources } from '@/components/studio/backstage/useSceneSources';

/**
 * One Share (StreamYard: the share goes into the layout, and that is what
 * viewers get). When the host's setup has a scene with a Screen layer, the
 * dock's Share fills that layer, the same capture the Scenes tab's "Share
 * your screen into the scene" makes, instead of adding a separate tile the
 * stream never shows (audit 2026-12-04 #12). Without such a scene, or for
 * guests and producers, Share is the plain screen tile as before.
 */

interface PlainShare { on: boolean; start: () => void; stop: () => void }

export function useDockShare({ isHost, scene, sources, plain, notify }: {
  isHost: boolean;
  scene: LiveScene | null;
  sources: ReturnType<typeof useSceneSources>;
  plain: PlainShare;
  notify: (type: 'info' | 'warning', message: string) => void;
}): PlainShare & { intoScene: boolean } {
  const names = isHost && scene ? scenesWithScreen(scene).map((s) => s.name) : [];
  const intoScene = names.length > 0 && !plain.on;
  const sharing = sources.sharing.includes('display');
  const { pick, stop } = sources;
  const label = names.join(', ');
  const start = useCallback(() => {
    void pick('display').then((problem) => {
      if (problem === '') return;
      if (problem) notify('warning', problem);
      else notify('info', `Your screen is in ${label}. Viewers see it there.`);
    });
  }, [pick, notify, label]);
  const stopScene = useCallback(() => stop('display'), [stop]);
  if (!intoScene) return { ...plain, intoScene: false };
  return { on: sharing, start, stop: stopScene, intoScene: true };
}
