import mongoose from 'mongoose';
import Session, { type ISession } from '../../models/Session';
import Webinar, { type IWebinar } from '../../models/Webinar';
import SessionEmbed, { type ISessionEmbed } from '../../models/SessionEmbed';
import { env } from '../../config/env';
import { cleanDomains, embedPlays, EMBED_ACCESS, frameAncestors, type EmbedAccess } from '../../utils/embedRules';
import { recordingPolicyOf } from '../../utils/recordingPolicy';
import { frontendBase } from '../growth/profile';

/**
 * The host's side of the embeddable player (stream-embed-player-chat): one
 * SessionEmbed per webinar session, owner only. Also the lookups every
 * public embed route shares, including the gate that decides whether the
 * embed plays (utils/embedRules.ts embedPlays).
 */

/** Anything that turns a public embed back into a registration one: tickets on, members-only, or the viewer watermark (it needs a known viewer). */
export const embedLocked = (w: Pick<IWebinar, 'tickets' | 'recordingPolicy' | 'members'>): boolean =>
  Boolean(w.tickets?.enabled) || Boolean(w.members?.only) || recordingPolicyOf(w.recordingPolicy).watermark;

export interface EmbedSettings {
  embedId: string; enabled: boolean; access: EmbedAccess; domains: string[];
  /** Public access is not possible now, and why. */
  locked: string | null;
  url: string;
}

export function lockReason(w: IWebinar): string | null {
  if (w.tickets?.enabled) return 'Tickets are on, so the embed asks people to register and pay first.';
  if (w.members?.only) return 'This show is for members only, so the embed sends people to its page.';
  if (recordingPolicyOf(w.recordingPolicy).watermark) return 'The viewer watermark is on, so the embed asks people to register first.';
  return null;
}

export const settingsView = (e: ISessionEmbed, w: IWebinar): EmbedSettings => ({
  embedId: e.embedId, enabled: e.enabled, access: e.access, domains: e.domains.map((d) => d.replace(/^https?:\/\//, '')),
  locked: lockReason(w), url: `${frontendBase()}/embed/${e.embedId}`,
});

export async function ownedSession(sessionId: unknown, userId: string | undefined): Promise<ISession | null> {
  const id = String(sessionId ?? '');
  if (!userId || !mongoose.Types.ObjectId.isValid(id)) return null;
  return Session.findOne({ _id: id, userId });
}

const allowLocal = (): boolean => env.NODE_ENV !== 'production';

/** Makes or changes the session's embed. A message when something is not allowed. */
export async function saveEmbed(session: ISession, w: IWebinar, body: Record<string, unknown>): Promise<ISessionEmbed | string> {
  const set: Record<string, unknown> = {};
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return 'enabled must be true or false.';
    set.enabled = body.enabled;
  }
  if ('access' in body) {
    if (!(EMBED_ACCESS as readonly unknown[]).includes(body.access)) return 'Choose who can watch from the embed.';
    if (body.access === 'public' && embedLocked(w)) return lockReason(w) ?? 'The embed cannot be public now.';
    set.access = body.access;
  }
  if ('domains' in body) {
    const { sources, dropped } = cleanDomains(body.domains, allowLocal());
    if (dropped.length) return `These are not websites: ${dropped.slice(0, 3).join(', ')}.`;
    set.domains = sources;
  }
  return SessionEmbed.findOneAndUpdate(
    { sessionId: session._id },
    { $set: set, $setOnInsert: { sessionId: session._id, userId: session.userId } },
    { upsert: true, new: true },
  );
}

export interface OpenEmbed { e: ISessionEmbed; w: IWebinar; session: ISession }

/** A turned-on embed with its webinar and session, by its public id. */
export async function openEmbed(embedId: unknown): Promise<OpenEmbed | null> {
  if (typeof embedId !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(embedId)) return null;
  const e = await SessionEmbed.findOne({ embedId, enabled: true });
  if (!e) return null;
  const [w, session] = await Promise.all([Webinar.findOne({ sessionId: e.sessionId }), Session.findById(e.sessionId)]);
  return w && session ? { e, w, session } : null;
}

export const playsNow = (o: OpenEmbed): boolean => embedPlays({ access: o.e.access, ticketsOn: embedLocked(o.w) });

/** The frame-ancestors value for /embed/<id> (asked by the web app's middleware on each load). */
export async function ancestorsOf(embedId: unknown): Promise<string> {
  const o = typeof embedId === 'string' && /^[A-Za-z0-9_-]{16}$/.test(embedId) ? await SessionEmbed.findOne({ embedId }).select('enabled domains').lean<{ enabled: boolean; domains: string[] }>() : null;
  return frameAncestors({ exists: Boolean(o), enabled: Boolean(o?.enabled), domains: o?.domains ?? [], self: frontendBase() });
}

/** Whether a public embed's viewer may still open the watch routes (checked by services/webinarWatch.ts openByToken). */
export async function embedViewerAllowed(sessionId: unknown, w: IWebinar): Promise<boolean> {
  const e = await SessionEmbed.findOne({ sessionId, enabled: true, access: 'public' }).select('_id').lean();
  return Boolean(e) && !embedLocked(w);
}
