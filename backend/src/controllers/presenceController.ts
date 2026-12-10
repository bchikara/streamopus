import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Session from '../models/Session';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * GET /api/sessions/presence — who is in the caller's sessions right now.
 *
 * Source of truth is LiveKit, the call server people are actually connected
 * to (room name = sessionId). The Participant collection is not used: the
 * current studio never emits the socket join that maintained it, and server
 * restarts leave its rows "connected" forever.
 */

export interface PresentPerson { sessionId: string; sessionName: string; userId: string; name: string; camera: boolean; mic: boolean; since: string | null }

const httpUrl = (ws: string) => ws.replace(/^ws(s?):\/\//, 'http$1://');

export const listPresence = async (req: Request, res: Response): Promise<void> => {
  try {
    const owner = new mongoose.Types.ObjectId(req.user!.userId);
    const sessions = await Session.find({ userId: owner, status: { $in: ['scheduled', 'waiting', 'active'] } })
      .select('_id name').lean<{ _id: mongoose.Types.ObjectId; name: string }[]>();
    if (!sessions.length) { res.json({ success: true, people: [] }); return; }

    const { RoomServiceClient, TrackSource } = await import('livekit-server-sdk');
    const rooms = new RoomServiceClient(httpUrl(env.LIVEKIT_WS_URL), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
    const nameOf = new Map(sessions.map((s) => [String(s._id), s.name]));
    const open = await rooms.listRooms(sessions.map((s) => String(s._id)));

    const people: PresentPerson[] = [];
    for (const room of open) {
      if (!room.numParticipants) continue;
      for (const p of await rooms.listParticipants(room.name)) {
        // A phone used as someone's camera is not a person in the studio.
        if (p.identity.startsWith('phone:')) continue;
        const live = (src: number) => p.tracks.some((t) => t.source === src && !t.muted);
        people.push({
          sessionId: room.name, sessionName: nameOf.get(room.name) ?? 'A session',
          userId: p.identity, name: p.name || p.identity, camera: live(TrackSource.CAMERA), mic: live(TrackSource.MICROPHONE),
          since: p.joinedAt ? new Date(Number(p.joinedAt) * 1000).toISOString() : null,
        });
      }
    }
    res.json({ success: true, people });
  } catch (error) {
    logger.error('GET /api/sessions/presence failed', { error: (error as Error).message });
    res.status(503).json({ success: false, message: 'Could not reach the call server to see who is in your studio' });
  }
};
