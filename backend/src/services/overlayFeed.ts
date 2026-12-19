import type { Server } from 'socket.io';
import mongoose from 'mongoose';
import Setup from '../models/Setup';
import { logger } from '../utils/logger';
import type { Scene } from '../utils/sceneSchema';
import type { BrandKit } from '../utils/brandSchema';
import type { ShowCue, ShowState } from '../utils/showState';
import { graphicsOnly } from '../utils/overlayLayers';
import { overlayRoom } from '../utils/overlayToken';
import { onAirShow } from './stageView';
import type { StageState } from './stageState';

/**
 * Pushes a setup's on-air graphics to its overlay link pages (OBS browser
 * sources) over socket.io, from the same stage-state broadcast that feeds the
 * studio and the stream renderer (services/stageState.ts broadcastStage). An
 * overlay page joins the room overlay:<token hash> (services/socketService.ts),
 * so only pages holding the current secret get anything, and revoking drops them.
 */

/** What an overlay page draws: the on-air scene's graphics, its brand, the on-air show and the server clock. */
export interface OverlayState { scene: Scene | null; brand: BrandKit | null; show: ShowState | null; serverNow: number; live: boolean }

/** The overlay payload for a session's stage state (pure). */
export function overlayFromStage(state: Pick<StageState, 'scene' | 'show' | 'serverNow'>): OverlayState {
  const scene = state.scene ? graphicsOnly(state.scene.active) : null;
  return { scene, brand: state.scene?.brand ?? null, show: onAirShow(state.show), serverNow: state.serverNow, live: true };
}

/** The overlay room of a session's current setup, so a fired moment reaches the same pages. */
const sessionRooms = new Map<string, string>();

async function roomOfSetup(setupId: string): Promise<string | null> {
  if (!mongoose.Types.ObjectId.isValid(setupId)) return null;
  const s = await Setup.findById(setupId).select('overlayHash').lean();
  return s?.overlayHash ? overlayRoom(s.overlayHash) : null;
}

/** After every stage broadcast: the setup's overlay pages get the new graphics. Never fails the broadcast. */
export async function emitOverlayFromStage(io: Pick<Server, 'to'>, state: StageState): Promise<void> {
  try {
    const room = state.scene ? await roomOfSetup(state.scene.setupId) : null;
    if (!room) { sessionRooms.delete(state.sessionId); return; }
    sessionRooms.set(state.sessionId, room);
    io.to(room).emit('overlay-state', overlayFromStage(state));
  } catch (error) {
    logger.warn('Overlay not updated', { sessionId: state.sessionId, error: (error as Error).message });
  }
}

/** A fired moment (Show panel): the overlay pages show it like the stream does. */
export function emitOverlayMoment(io: Pick<Server, 'to'>, sessionId: string, cue: ShowCue): void {
  const room = sessionRooms.get(sessionId);
  if (room) io.to(room).emit('overlay-moment', { id: cue.id, text: cue.text, ms: cue.ms });
}

/** Straight to one overlay room (a setup edited while no session shows it). */
export function emitOverlayState(io: Pick<Server, 'to'>, hash: string, state: OverlayState): void {
  io.to(overlayRoom(hash)).emit('overlay-state', state);
}
