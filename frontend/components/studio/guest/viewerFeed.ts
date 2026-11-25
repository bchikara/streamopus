import type { Scene } from '@/lib/stage/scene';
import type { StudioParticipant } from '@/contexts/studioTypes';

/**
 * Rules for a guest's "What viewers see" (Ecamm Live's Interview Mode program
 * feed). Kept pure so checks run them without a browser.
 */

/** Offered only while a composed program goes out: a stream, or a take that records the finished show. */
export function viewerViewAvailable({ live, recording, programOnAir }: { live: boolean; recording: boolean; programOnAir: boolean }): boolean {
  return live || (recording && programOnAir);
}

/**
 * The scene with every sound layer muted, nested scenes too. The guest already
 * hears everyone directly; the program's own sound playing again would echo.
 */
export function silentScene(scene: Scene): Scene {
  return {
    ...scene,
    layers: scene.layers.map((l) => ({ ...l, muted: true })),
    ...(scene.nested ? { nested: scene.nested.map(silentScene) } : {}),
  };
}

/** The people on stage (by the room metadata the stream renderer reads), keyed by user id for programTiles. */
export function onStageOf(participants: Map<string, StudioParticipant>, stage: string[]): Map<string, StudioParticipant> {
  const out = new Map<string, StudioParticipant>();
  participants.forEach((p) => { if (stage.includes(p.userId)) out.set(p.userId, p); });
  return out;
}
