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

/**
 * Does the scene on air put people in the picture? Be right back, Starting
 * soon and Ending are art and words only, so a guest still talking there is
 * talking to nobody (audit 2026-12-04 #13). Nested scenes count, and so
 * does a screen that hands its frame to the people when nothing is shared.
 */
export function showsPeople(scene: Scene, depth = 0): boolean {
  return scene.layers.some((l) => {
    if (!l.visible) return false;
    if (l.type === 'person' || l.type === 'grid' || (l.type === 'display' && l.props.empty === 'people')) return true;
    if (l.type !== 'scene' || depth > 2) return false;
    const child = scene.nested?.find((n) => n.id === String(l.props.sceneId));
    return Boolean(child && showsPeople(child, depth + 1));
  });
}

/** The people on stage (by the room metadata the stream renderer reads), keyed by user id for programTiles. */
export function onStageOf(participants: Map<string, StudioParticipant>, stage: string[]): Map<string, StudioParticipant> {
  const out = new Map<string, StudioParticipant>();
  participants.forEach((p) => { if (stage.includes(p.userId)) out.set(p.userId, p); });
  return out;
}
