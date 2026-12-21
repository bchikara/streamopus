import { Request, Response } from 'express';
import { emailConfigured } from '../services/notify';
import { emailKinds, listNotifications, markRead, parseListQuery, parseReadBody, setEmailKinds } from '../services/notifications';
import { logger } from '../utils/logger';
import { lifecycleTopics, setLifecycleTopics } from '../services/lifecycle/prefs';
import { batchSetting, setBatchSetting } from '../services/notifyDigest';
import { isBatchSetting } from '../utils/notifyBatch';

const me = (req: Request): string => String(req.user?.userId);

/** GET /api/notifications?before=<id>&limit=20: newest first, with the unread count and the next page's cursor. */
export const getNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = await listNotifications(me(req), parseListQuery(req.query as Record<string, unknown>));
    res.json({ success: true, ...page });
  } catch (error) {
    logger.error('List notifications failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your notifications' });
  }
};

/** POST /api/notifications/read { ids: string[] } or { all: true }. */
export const readNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const target = parseReadBody(req.body);
    if (!target) { res.status(400).json({ success: false, message: 'Say which: ids or all' }); return; }
    res.json({ success: true, unread: await markRead(me(req), target) });
  } catch (error) {
    logger.error('Mark notifications read failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not mark them read' });
  }
};

/** GET /api/notifications/settings: which kinds also email, and whether this server can send mail at all. */
export const getNotificationSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const [email, lifecycle, batch] = await Promise.all([emailKinds(me(req)), lifecycleTopics(me(req)), batchSetting(me(req))]);
    res.json({ success: true, email, lifecycle, batch, emailAvailable: emailConfigured() });
  } catch (error) {
    logger.error('Notification settings failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your notification settings' });
  }
};

/** PUT /api/notifications/settings { email?: kinds[], lifecycle?: topics[], batch?: immediate|15m|hourly|daily|off } (at least one); answers all as saved. */
export const putNotificationSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = (req.body ?? {}) as { email?: unknown; lifecycle?: unknown; batch?: unknown };
    const bad = (v: unknown) => v !== undefined && !Array.isArray(v);
    if (body.batch !== undefined && !isBatchSetting(body.batch)) { res.status(400).json({ success: false, message: 'Pick how often comment and approval emails come' }); return; }
    if ((body.email === undefined && body.lifecycle === undefined && body.batch === undefined) || bad(body.email) || bad(body.lifecycle)) { res.status(400).json({ success: false, message: 'Send email kinds and/or lifecycle topics as lists' }); return; }
    if (isBatchSetting(body.batch)) await setBatchSetting(me(req), body.batch);
    const email = body.email === undefined ? await emailKinds(me(req)) : await setEmailKinds(me(req), body.email);
    const lifecycle = body.lifecycle === undefined ? await lifecycleTopics(me(req)) : await setLifecycleTopics(me(req), body.lifecycle);
    if (!email || !lifecycle) { res.status(400).json({ success: false, message: 'email and lifecycle must be lists' }); return; }
    res.json({ success: true, email, lifecycle, batch: await batchSetting(me(req)), emailAvailable: emailConfigured() });
  } catch (error) {
    logger.error('Save notification settings failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save your notification settings' });
  }
};
