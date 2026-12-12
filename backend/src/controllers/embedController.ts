import type { Request, Response } from 'express';
import Webinar from '../models/Webinar';
import SessionEmbed from '../models/SessionEmbed';
import { logger } from '../utils/logger';
import { ancestorsOf, openEmbed, ownedSession, playsNow, saveEmbed, settingsView, type OpenEmbed } from '../services/embed/embedStore';
import { embedView, newEmbedViewer, renameEmbedViewer } from '../services/embed/embedView';
import { holdOf } from '../services/trust/holds';
import { customHostMatch } from '../middleware/customHost';
import { hostServes } from '../services/customDomains/resolve';
import { webinarHome } from '../services/webinarService';

/**
 * The embeddable player REST (/api/embed; stream-embed-player-chat). Host
 * (owner of the session only, anyone else 404): read and change the embed.
 * Public: the frame's CSP source list, the event card, and making or renaming
 * an embed viewer on a public embed. A registration embed never hands out a
 * viewer, a stream or a replay.
 */

const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};
const gone = (res: Response) => res.status(404).json({ success: false, message: 'This embed is not available.' });

/** The public embed, or the answer already sent: 404 when there is none, 410 when staff took the event down or the host is suspended (trust/holds.ts). */
async function openPublic(embedId: unknown, res: Response): Promise<OpenEmbed | null> {
  const o = await openEmbed(embedId);
  // On a workspace's custom domain only that workspace's embeds open (middleware/customHost.ts).
  if (!o || !(await hostServes(customHostMatch(res), await webinarHome(o.session)))) { gone(res); return null; }
  const hold = await holdOf({ ownerId: o.w.userId, takedown: o.w.takedown });
  if (hold) { res.setHeader('Cache-Control', 'no-store'); res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return null; }
  return o;
}

/** GET /api/embed/session/:sessionId */
export const getEmbedSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownedSession(req.params.sessionId, req.user?.userId);
    if (!session) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    const [w, e] = await Promise.all([Webinar.findOne({ sessionId: session._id }), SessionEmbed.findOne({ sessionId: session._id })]);
    res.json({ success: true, webinar: Boolean(w), embed: w && e ? settingsView(e, w) : null });
  } catch (e) { fail(res, 'Embed settings read failed')(e); }
};

/** PUT /api/embed/session/:sessionId {enabled?, access?, domains?} — makes the embed on first save. */
export const putEmbedSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await ownedSession(req.params.sessionId, req.user?.userId);
    if (!session) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    const w = await Webinar.findOne({ sessionId: session._id });
    if (!w) { res.status(409).json({ success: false, message: 'Turn on registration for this session first; the embed shows its watch page.' }); return; }
    const saved = await saveEmbed(session, w, (req.body ?? {}) as Record<string, unknown>);
    if (typeof saved === 'string') { res.status(400).json({ success: false, message: saved }); return; }
    logger.info('Embed changed', { sessionId: String(session._id), access: saved.access, enabled: saved.enabled, domains: saved.domains.length });
    res.json({ success: true, embed: settingsView(saved, w) });
  } catch (e) { fail(res, 'Embed change failed')(e); }
};

/** GET /api/embed/:embedId/frame — the frame-ancestors value; read by the web app on each /embed load. */
export const getFrame = async (req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ancestors: await ancestorsOf(req.params.embedId) });
  } catch (e) { fail(res, 'Embed frame read failed')(e); }
};

/** GET /api/embed/:embedId — the event card. */
export const getEmbed = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openPublic(req.params.embedId, res);
    if (!o) return;
    res.json({ success: true, embed: await embedView(o) });
  } catch (e) { fail(res, 'Embed read failed')(e); }
};

/** POST /api/embed/:embedId/viewer {name?} — a viewer of a public embed. */
export const postViewer = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openPublic(req.params.embedId, res);
    if (!o) return;
    if (!playsNow(o)) { res.status(403).json({ success: false, code: 'register', message: 'Register to watch this event.' }); return; }
    res.status(201).json({ success: true, ...(await newEmbedViewer(o, (req.body as { name?: unknown } | undefined)?.name)) });
  } catch (e) { fail(res, 'Embed viewer failed')(e); }
};

/** PUT /api/embed/:embedId/viewer {token, name} — the viewer's chat name. */
export const putViewer = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await openPublic(req.params.embedId, res);
    if (!o) return;
    if (!playsNow(o)) { gone(res); return; }
    const body = (req.body ?? {}) as { token?: unknown; name?: unknown };
    const name = await renameEmbedViewer(o, body.token, body.name);
    if (!name) { gone(res); return; }
    res.json({ success: true, name });
  } catch (e) { fail(res, 'Embed rename failed')(e); }
};
