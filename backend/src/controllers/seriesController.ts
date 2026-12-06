import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Session from '../models/Session';
import User from '../models/User';
import { SessionSeries, type ISessionSeries } from '../models/SessionSeries';
import { actionFor, canInProject } from '../services/workspaceAccess';
import { cancelSeries, createSeries, editFollowing, SeriesInputError } from '../services/series/seriesService';
import { overridesOf, seriesLinkFor, shapeOf } from '../services/series/seriesInvites';
import { seriesIcs } from '../services/series/seriesIcs';
import { senderAddress } from '../services/emailService';
import { repeatLabel, seriesLabel } from '../utils/recurrence';
import { logger } from '../utils/logger';

/**
 * REST for repeating bookings (/api/series). Only the person who booked the
 * series may see or change it, as with one booking (sessionController);
 * anyone else gets 404, so ids reveal nothing. Each date is an ordinary
 * session under /api/sessions.
 */

const SAFE = '_id name description kind timezone startTime endTime rule status projectId splitFrom exdates invitees createdAt';

function view(s: ISessionSeries) {
  const shape = shapeOf(s);
  return {
    id: String(s._id), name: s.name, description: s.description ?? '', kind: s.kind, timezone: s.timezone,
    startTime: s.startTime, endTime: s.endTime, rule: shape.rule, status: s.status, projectId: String(s.projectId),
    label: repeatLabel(shape.rule), fullLabel: seriesLabel(shape.rule), exdates: s.exdates,
    invitees: s.invitees.map((i) => ({ email: i.email, role: i.role, invited: Boolean(i.invitedAt) })),
  };
}

async function ownSeries(req: Request): Promise<ISessionSeries | null> {
  const id = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const s = await SessionSeries.findById(id);
  return s && String(s.userId) === String(req.user?.userId) ? s : null;
}

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Series not found' });

function failed(res: Response, error: unknown, what: string): void {
  if (error instanceof SeriesInputError) { res.status(400).json({ success: false, message: error.message }); return; }
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Could not save the series. Try again.' });
}

/** GET /api/series — the caller's series (names and repeat words for the Bookings list). */
export const listSeries = async (req: Request, res: Response): Promise<void> => {
  try {
    const rows = await SessionSeries.find({ userId: req.user?.userId }).sort({ createdAt: -1 }).limit(200).select(SAFE);
    res.json({ success: true, series: rows.map(view) });
  } catch (error) { failed(res, error, 'Series list failed'); }
};

/** POST /api/series {projectId, name, date, startTime, endTime, timezone, description?, invitees?, kind?, repeat: {freq, until | count}} */
export const postSeries = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = body.projectId;
    if (typeof projectId !== 'string' || !(await canInProject(String(req.user?.userId), projectId, actionFor(req)))) {
      res.status(404).json({ success: false, message: 'Show not found' });
      return;
    }
    const { series, sessions } = await createSeries(String(req.user?.userId), projectId, body);
    res.status(201).json({ success: true, series: view(series), sessions });
  } catch (error) { failed(res, error, 'Series create failed'); }
};

/** GET /api/series/:id — the series and its dates made so far. */
export const getSeries = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownSeries(req);
    if (!s) { notFound(res); return; }
    const sessions = await Session.find({ seriesId: s._id }).sort({ seriesIndex: 1 }).select('name date startTime endTime timezone status seriesIndex seriesDate seriesDetached shareToken slug');
    res.json({ success: true, series: view(s), sessions });
  } catch (error) { failed(res, error, 'Series read failed'); }
};

/** PUT /api/series/:id/following {fromSessionId, name?, startTime?, endTime?, timezone?, description?, invitees?, repeat?} */
export const putFollowing = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownSeries(req);
    const fromId = (req.body as { fromSessionId?: unknown })?.fromSessionId;
    const from = s && typeof fromId === 'string' && mongoose.Types.ObjectId.isValid(fromId) ? await Session.findOne({ _id: fromId, seriesId: s._id }) : null;
    if (!s || !from) { notFound(res); return; }
    if (s.status !== 'active') { res.status(409).json({ success: false, message: 'This series was cancelled.' }); return; }
    if (from.status !== 'scheduled') { res.status(409).json({ success: false, message: 'That date has already started. Change a later one.' }); return; }
    const next = await editFollowing(s, from, (req.body ?? {}) as Record<string, unknown>);
    const sessions = await Session.find({ seriesId: next._id }).sort({ seriesIndex: 1 });
    res.json({ success: true, series: view(next), sessions });
  } catch (error) { failed(res, error, 'Series edit failed'); }
};

/** POST /api/series/:id/cancel — every date to come is cancelled. */
export const postCancel = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownSeries(req);
    if (!s) { notFound(res); return; }
    if (s.status === 'cancelled') { res.json({ success: true, cancelled: 0 }); return; }
    const cancelled = await cancelSeries(s);
    res.json({ success: true, cancelled });
  } catch (error) { failed(res, error, 'Series cancel failed'); }
};

/** GET /api/series/:id/ics — the series as one repeating calendar event for the host's own calendar. */
export const getSeriesIcs = async (req: Request, res: Response): Promise<void> => {
  try {
    const s = await ownSeries(req);
    if (!s) { notFound(res); return; }
    const me = await User.findById(s.userId).select('name email').lean<{ name?: string; email?: string }>();
    const link = await seriesLinkFor(s, 'guest');
    const ics = seriesIcs(shapeOf(s), {
      sequence: s.inviteSequence ?? 0, link, organizer: { name: me?.name || 'Cue', email: senderAddress() },
      attendee: { email: me?.email || senderAddress(), role: 'producer' },
    }, await overridesOf(s));
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="series.ics"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(ics);
  } catch (error) { failed(res, error, 'Series calendar file failed'); }
};
