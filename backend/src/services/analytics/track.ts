import mongoose from 'mongoose';
import { WITH_TRASHED } from '../../models/trash';
import { Project } from '../../models/Project';
import User from '../../models/User';
import { checkEvent, type EventName, type EventProps } from '../../utils/analytics/catalogue';
import { logger } from '../../utils/logger';
import { FUNNEL_EVENTS } from '../../utils/analytics/funnelRules';
import { noteFunnel } from './funnel';
import { analyticsOn, sendEvent } from './provider';

/**
 * The one server-side product-analytics call (docs/ANALYTICS.md):
 *
 *   track(userId, 'studio_created', {});
 *   track(hostId, 'recording_started', { audio_only, rehearsal }, { dedupeKey: recordingId });
 *
 * Fire and forget: never throws, never slows the action that triggered it.
 * Sends nothing when analytics is off, for guests, for accounts that turned
 * off "Share product usage", or for an event or property the catalogue
 * (utils/analytics/catalogue.ts) does not allow. The account id is the only
 * identifier; properties are numbers, booleans or fixed words. Funnel events
 * also mark the trial funnel in Cue's own database (services/analytics/funnel.ts),
 * with the same consent check, even when PostHog is not set up.
 */

export interface TrackOptions { dedupeKey?: string }

const validId = (id: string): boolean => mongoose.Types.ObjectId.isValid(id);

/** Whether this account may be measured: a real account that has not opted out. */
export async function mayTrack(userId: string): Promise<boolean> {
  const u = await User.findById(userId).select('provider analyticsOptOut').lean<{ provider?: string; analyticsOptOut?: boolean }>();
  return Boolean(u) && u?.provider !== 'guest' && u?.analyticsOptOut !== true;
}

/** Whether anything would happen for this event: PostHog is set up, or it moves the trial funnel. */
const wanted = (event: string): boolean => analyticsOn() || FUNNEL_EVENTS.has(event);

async function deliver(userId: string, event: EventName, props: Record<string, number | boolean | string>, opts: TrackOptions): Promise<void> {
  if (!(await mayTrack(userId))) return;
  const at = new Date();
  if (FUNNEL_EVENTS.has(event)) await noteFunnel(userId, event, props, at).catch((err: unknown) => logger.warn('Funnel step skipped', { event, err: String(err) }));
  if (analyticsOn()) await sendEvent({ event, distinctId: userId, props, at, dedupeKey: opts.dedupeKey });
}

export function track<E extends EventName>(userId: unknown, event: E, props: EventProps<E>, opts: TrackOptions = {}): void {
  if (!wanted(event)) return;
  const id = userId == null ? '' : String(userId);
  if (!validId(id)) return;
  const checked = checkEvent(event, props, 'server');
  if (!checked.ok) { logger.warn('Analytics event refused', { error: checked.error }); return; }
  deliver(id, checked.event, checked.props, opts).catch((err: unknown) => logger.warn('Analytics event skipped', { event, err: String(err) }));
}

/** An event that happened in a show: credited to the show's owner. */
export function trackForShow<E extends EventName>(projectId: unknown, event: E, props: EventProps<E>, opts: TrackOptions = {}): void {
  if (!wanted(event)) return;
  const id = projectId == null ? '' : String(projectId);
  if (!validId(id)) return;
  // A show in the Trash still credits its owner (its purge is an event too).
  Project.findById(id).setOptions(WITH_TRASHED).select('userId').lean<{ userId?: mongoose.Types.ObjectId }>()
    .then((p) => { if (p?.userId) track(String(p.userId), event, props, opts); })
    .catch((err: unknown) => logger.warn('Analytics event skipped', { event, err: String(err) }));
}

/**
 * An event posted by the browser (POST /api/analytics/events): only the
 * catalogue's client events, checked like any other. `app_opened` counts once
 * per account per UTC day. Returns the refusal, or null when accepted.
 */
export function trackFromClient(userId: string, event: unknown, props: unknown, now = new Date()): string | null {
  const checked = checkEvent(event, props, 'client');
  if (!checked.ok) return checked.error;
  if (!wanted(checked.event) || !validId(userId)) return null;
  const dedupeKey = checked.event === 'app_opened' ? `${userId}:${now.toISOString().slice(0, 10)}` : undefined;
  deliver(userId, checked.event, checked.props, { dedupeKey }).catch((err: unknown) => logger.warn('Analytics event skipped', { event: checked.event, err: String(err) }));
  return null;
}
