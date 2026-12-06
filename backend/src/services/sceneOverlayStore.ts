import mongoose from 'mongoose';
import Session from '../models/Session';
import { applySceneOverlay, combinedRev, sceneOverlayOf } from '../utils/sceneOverlay';
import type { Scene } from '../utils/sceneSchema';

/**
 * Where a producer's session-only scene edits live (utils/sceneOverlay.ts):
 * on the Session, keyed to the setup they were made on. A patch for another
 * setup (the session switched setups) is ignored, not applied.
 */

interface OverlaySession { _id: unknown; sceneOverlay?: { setupId?: unknown; patch?: unknown; rev?: number } | null }

/** The patch and its revision when it belongs to `setupId`, else none (revision 0). */
export function overlayOf(session: OverlaySession, setupId: string): { patch: unknown; rev: number } {
  const o = session.sceneOverlay;
  if (!o || String(o.setupId ?? '') !== setupId) return { patch: null, rev: 0 };
  return { patch: o.patch ?? null, rev: typeof o.rev === 'number' ? o.rev : 0 };
}

/** The setup's scenes as this session shows them. */
export function sessionScenes(session: OverlaySession, setupId: string, scenes: Scene[]): Scene[] {
  const { patch } = overlayOf(session, setupId);
  return patch ? applySceneOverlay(scenes, patch) : scenes;
}

/** The revision the studio editor works against: the setup's and this session's patch, together. */
export function sessionScenesRev(session: OverlaySession, setupId: string, setupRev: number): number {
  return combinedRev(setupRev, overlayOf(session, setupId).rev);
}

/**
 * Saves a producer's edit as this session's patch, only if the patch is still
 * at `rev` (two producers saving at once: the second one gets a conflict).
 * `saved` and `next` are cleaned scenes and the change passed the producer rules.
 */
export async function writeOverlay(sessionId: string, setupId: string, rev: number, saved: Scene[], next: Scene[], by: string | undefined): Promise<number | null> {
  const setupOid = new mongoose.Types.ObjectId(setupId);
  const current = rev === 0
    ? [{ sceneOverlay: { $exists: false } }, { sceneOverlay: null }, { 'sceneOverlay.setupId': { $ne: setupOid } }, { 'sceneOverlay.rev': 0 }]
    : [{ 'sceneOverlay.setupId': setupOid, 'sceneOverlay.rev': rev }];
  const value = { setupId: setupOid, patch: sceneOverlayOf(saved, next), rev: rev + 1, at: new Date(), ...(by && mongoose.Types.ObjectId.isValid(by) ? { by: new mongoose.Types.ObjectId(by) } : {}) };
  const r = await Session.updateOne({ _id: sessionId, $or: current }, { $set: { sceneOverlay: value } });
  return r.modifiedCount === 1 ? rev + 1 : null;
}

/** Drops the session's patch (the setup itself now holds the edits, a pack switch, or the show ended). */
export async function clearOverlay(sessionId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  await Session.updateOne({ _id: sessionId }, { $unset: { sceneOverlay: 1 } });
}
