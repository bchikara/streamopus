import type { Request, Response } from 'express';
import { env } from '../config/env';
import User from '../models/User';
import { findSessionRole } from '../services/sessionAccess';
import { livekitConfig } from '../services/livekitServer';
import { LIVEKIT_TOKEN_TTL_SECONDS } from '../services/livekitKick';
import { claimCameraLink, connectedPhones, createCameraLink, myCamera, phoneTake, revokeMine, openCamera } from '../services/phoneCamera';
import { CAMERA_HEADER } from '../middleware/phoneCameraAuth';
import { CAMERA_LINK_CLOSED, phoneIdentity } from '../utils/phoneCameraToken';
import { logger } from '../utils/logger';

/**
 * REST for "Use your phone as a camera" (services/phoneCamera.ts).
 * Studio side (signed in): make a link, read and turn off your own phone, list
 * the session's connected phones (crew). Phone side: spend the link once for a
 * device key, then read the take state and get a publish-only LiveKit token.
 */

const fail = (res: Response, e: unknown, what: string): void => {
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

/** POST /api/phone-cameras {sessionId} */
export async function createCamera(req: Request, res: Response): Promise<void> {
  try {
    const sessionId = (req.body as { sessionId?: unknown }).sessionId;
    const link = typeof sessionId === 'string' ? await createCameraLink(String(req.user?.userId), sessionId) : null;
    if (!link) { res.status(403).json({ success: false, message: 'You can add a phone camera only while you are in this show.' }); return; }
    const url = `${env.FRONTEND_URL.replace(/\/$/, '')}/c/${link.token}`;
    res.json({ success: true, id: link.id, url, expiresAt: link.expiresAt.toISOString() });
  } catch (e) { fail(res, e, 'Phone camera link failed'); }
}

/** GET /api/phone-cameras/mine?sessionId= : the caller's own phone in this session (polled by the studio dialog). */
export async function mineStatus(req: Request, res: Response): Promise<void> {
  try {
    const status = await myCamera(String(req.user?.userId), String((req.query as { sessionId?: unknown }).sessionId ?? ''));
    res.json({ success: true, camera: status });
  } catch (e) { fail(res, e, 'Phone camera status failed'); }
}

/** DELETE /api/phone-cameras/:id : the caller turns their own phone off. */
export async function turnOff(req: Request, res: Response): Promise<void> {
  try {
    if (!(await revokeMine(String(req.user?.userId), String(req.params.id)))) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true });
  } catch (e) { fail(res, e, 'Phone camera turn off failed'); }
}

/** GET /api/phone-cameras/session/:sessionId : connected phones, for anyone on the session (names come from the room). */
export async function sessionPhones(req: Request, res: Response): Promise<void> {
  try {
    const access = await findSessionRole(String(req.params.sessionId), req.user?.userId ? String(req.user.userId) : undefined);
    if (!access) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true, phones: await connectedPhones(String(access.session._id)) });
  } catch (e) { fail(res, e, 'Phone camera list failed'); }
}

/** POST /api/phone-cameras/claim {token} : the phone spends the link once and gets its device key. */
export async function claim(req: Request, res: Response): Promise<void> {
  try {
    const got = await claimCameraLink((req.body as { token?: unknown }).token);
    if (!got) { res.status(410).json({ success: false, message: CAMERA_LINK_CLOSED, cameraClosed: true }); return; }
    res.json({ success: true, key: got.key });
  } catch (e) { fail(res, e, 'Phone camera claim failed'); }
}

/** GET /api/phone-cameras/phone/state (X-Camera-Key): who this phone is a camera for, and the take to record. */
export async function phoneState(req: Request, res: Response): Promise<void> {
  try {
    const grant = await openCamera(req.headers[CAMERA_HEADER]);
    if (!grant) { res.status(401).json({ success: false, cameraClosed: true }); return; }
    const [owner, take] = await Promise.all([
      User.findById(grant.userId).select('name').lean<{ name?: string } | null>(),
      phoneTake(grant),
    ]);
    res.json({
      success: true, ownerName: owner?.name || 'your', showName: grant.session.name || 'the show', sessionId: grant.sessionId,
      projectId: grant.projectId, participantId: grant.userId, onStage: grant.onStage, take, serverNow: Date.now(),
    });
  } catch (e) { fail(res, e, 'Phone camera state failed'); }
}

/**
 * POST /api/phone-cameras/phone/token (X-Camera-Key): a LiveKit token for the
 * main room as `phone:<owner>`. Publish the camera only: no microphone, no
 * screen, no data, and no subscribing to anyone.
 */
export async function phoneToken(req: Request, res: Response): Promise<void> {
  try {
    const grant = await openCamera(req.headers[CAMERA_HEADER]);
    if (!grant) { res.status(401).json({ success: false, cameraClosed: true }); return; }
    const { AccessToken, TrackSource } = await import('livekit-server-sdk');
    const { apiKey, apiSecret, wsUrl } = livekitConfig();
    const owner = await User.findById(grant.userId).select('name').lean<{ name?: string } | null>();
    const at = new AccessToken(apiKey, apiSecret, {
      identity: phoneIdentity(grant.userId),
      name: (owner?.name || 'Phone').slice(0, 80),
      metadata: JSON.stringify({ role: 'phone', of: grant.userId }),
      ttl: LIVEKIT_TOKEN_TTL_SECONDS,
    });
    at.addGrant({
      roomJoin: true, room: grant.sessionId, canPublish: true, canPublishSources: [TrackSource.CAMERA],
      canSubscribe: false, canPublishData: false, canUpdateOwnMetadata: false,
    });
    res.json({ success: true, token: await at.toJwt(), wsUrl, identity: phoneIdentity(grant.userId) });
  } catch (e) { fail(res, e, 'Phone camera token failed'); }
}

