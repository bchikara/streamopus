import mongoose from 'mongoose';
import Webinar, { type IWebinar } from '../../models/Webinar';
import Registrant, { type IRegistrant } from '../../models/Registrant';
import Session, { type ISession } from '../../models/Session';
import { CrmSync, type ICrmSync } from '../../models/CrmSync';
import { crmEnv } from '../../config/crmEnv';
import { logger } from '../../utils/logger';
import { ACCESS_FILTER, hasAccess } from '../../utils/payments/ticketRules';
import {
  contactHash, contactOf, crmOf, MAX_SYNC_ATTEMPTS, retryWait, statusOf, VENDOR_NAME, wanted,
  type ContactFacts, type ContactStatus, type CrmVendor, type WebinarCrm,
} from '../../utils/crmRules';
import { bookedShowOver } from '../sessionIdle';
import { slotOf } from '../webinarService';
import { notify } from '../notify';
import { ADAPTERS, crmConfig } from './config';
import { crmConnectionOf, crmHttp, markLost, withCrm } from './connections';
import { emitWebinarEvent } from './webinarEvents';
import { ConnectorError } from './types';

/**
 * Sends registrants to the host's CRM (tracker web-branded-pages-crm): on
 * registering, when the first replay minute is credited, after the show
 * (attended with live minutes, or no-show), and when the host presses Send
 * again or Retry. Each send is a turn on the registrant's CrmSync row: the
 * row's `seq` grows with every queued change and a job for an older seq does
 * nothing, so changes never race. The contact is upserted by email at the
 * vendor and the facts' fingerprint is kept, so a repeat changes nothing.
 * Transient failures retry (1, 5, 30 min, 2 h, 6 h); a refusal or the last
 * try fails the contact and tells the host once a day per webinar
 * (notification `crm_sync_failed`, email on by default, the post-failure
 * pattern); lost access marks the connection for reconnecting. The workspace's
 * signed webhooks get the same changes when the host turned that on.
 */

type Id = mongoose.Types.ObjectId;
type RegLean = Pick<IRegistrant, 'email' | 'name' | 'answers' | 'watch' | 'payment' | 'createdAt' | 'webinarId'> & { _id: Id };
const REG_FIELDS = 'email name answers watch payment createdAt webinarId';

export type QueueReason = 'registered' | 'replay' | 'after-show' | 'resend' | 'retry';

async function factsOf(r: RegLean, session: ISession, now: number): Promise<ContactFacts> {
  const over = await bookedShowOver(session, slotOf(session), now);
  return {
    email: r.email, name: r.name, answers: r.answers ?? [], liveSec: r.watch?.liveSec ?? 0, replaySec: r.watch?.replaySec ?? 0,
    joined: Boolean(r.watch?.liveFirstAt), showOver: over,
  };
}

async function enqueue(syncId: string, seq: number, attempt: number, delayMs: number): Promise<void> {
  const { enqueueCrmSync } = await import('../../queues/crmSyncQueue');
  await enqueueCrmSync({ syncId, seq, attempt }, delayMs);
}

/** Starts a turn for one registrant at the CRM (a new seq) and queues it. */
async function startTurn(w: IWebinar, r: RegLean, vendor: CrmVendor): Promise<void> {
  const row = await CrmSync.findOneAndUpdate(
    { registrantId: r._id, vendor },
    { $setOnInsert: { webinarId: w._id, sessionId: w.sessionId, userId: w.userId }, $set: { state: 'pending', attempts: 0, nextTryAt: null }, $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  await enqueue(String(row._id), row.seq, 1, 0);
}

/** One registrant's change: queued to the CRM and sent to the webhooks, as the host chose. Never throws. */
export async function queueContact(registrantId: unknown, reason: QueueReason, now = Date.now()): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(registrantId))) return;
    const r = await Registrant.findById(registrantId).select(REG_FIELDS).lean<RegLean>();
    if (!r || !hasAccess(r.payment)) return;
    const w = await Webinar.findById(r.webinarId);
    const crm = crmOf(w?.crm);
    if (!w || (!crm.vendor && !crm.webhook)) return;
    const session = await Session.findById(w.sessionId);
    if (!session) return;
    const facts = await factsOf(r, session, now);
    const status = statusOf(facts);
    if (crm.webhook) await emitWebinarEvent(session, w, r, status, facts);
    if (crm.vendor && (wanted(crm.sync, status) || reason === 'retry')) await startTurn(w, r, crm.vendor);
  } catch (error) {
    logger.warn('CRM sync not queued', { reason, error: (error as Error).message });
  }
}

/** Every registrant of one webinar (Send again, after the show). Returns how many were queued. */
export async function queueAll(w: IWebinar, reason: QueueReason, now = Date.now()): Promise<number> {
  const ids = await Registrant.find({ webinarId: w._id, ...ACCESS_FILTER }).select('_id').limit(20_000).lean<Array<{ _id: Id }>>();
  for (const { _id } of ids) await queueContact(_id, reason, now);
  return ids.length;
}

/** Retry: every contact of this webinar that failed or waits for a reconnect gets a fresh turn. */
export async function retryFailed(w: IWebinar): Promise<number> {
  const rows = await CrmSync.find({ webinarId: w._id, state: { $in: ['failed', 'reconnect'] } }).select('registrantId').lean<Array<{ registrantId: Id }>>();
  for (const row of rows) await queueContact(row.registrantId, 'retry');
  return rows.length;
}

/**
 * After the show: attended (with live minutes) or no-show for everyone, once
 * per booked start (claimed on `crmAfterShowFor`, so two ticks or two
 * instances never both send). Called on the reminder tick.
 */
export async function afterShowPass(w: IWebinar, session: ISession, now = Date.now()): Promise<number> {
  const crm = crmOf(w.crm);
  if ((!crm.vendor && !crm.webhook) || session.status === 'cancelled') return 0;
  const slot = slotOf(session);
  if (w.crmAfterShowFor === slot.start || !(await bookedShowOver(session, slot, now))) return 0;
  const claimed = await Webinar.updateOne({ _id: w._id, crmAfterShowFor: { $ne: slot.start } }, { $set: { crmAfterShowFor: slot.start } });
  if (claimed.modifiedCount !== 1) return 0;
  return queueAll(w, 'after-show', now);
}

type Outcome = 'stale' | 'gone' | 'same' | 'synced' | 'retry' | 'failed' | 'reconnect';

/** One attempt of one turn (the queue's job). */
export async function runSync(syncId: string, seq: number, attempt: number, now = Date.now()): Promise<Outcome> {
  const row = await CrmSync.findById(syncId);
  if (!row || row.seq !== seq) return 'stale';
  const r = await Registrant.findById(row.registrantId).select(REG_FIELDS).lean<RegLean>();
  const w = r ? await Webinar.findById(row.webinarId) : null;
  const session = w ? await Session.findById(w.sessionId) : null;
  if (!r || !w || !session || !hasAccess(r.payment)) { await CrmSync.deleteOne({ _id: row._id, seq }); return 'gone'; }
  const crm = crmOf(w.crm);
  if (crm.vendor !== row.vendor) { await CrmSync.deleteOne({ _id: row._id, seq }); return 'gone'; }
  const facts = await factsOf(r, session, now);
  const contact = contactOf(facts, crm, { id: String(w._id), title: session.name }, w.fields);
  const hash = contactHash(row.vendor, contact, crm.listId);
  if (row.hash === hash && row.syncedAt) {
    await CrmSync.updateOne({ _id: row._id, seq }, { $set: { state: 'synced', contactStatus: contact.status }, $unset: { lastError: 1 } });
    return 'same';
  }
  return send(row, w, session, crm, { contact, hash, attempt });
}

async function send(row: ICrmSync, w: IWebinar, session: ISession, crm: WebinarCrm, x: { contact: ReturnType<typeof contactOf>; hash: string; attempt: number }): Promise<Outcome> {
  const vendor = row.vendor;
  const conn = await crmConnectionOf(w.userId, vendor);
  if (!conn) return fail(row, w, session, `${VENDOR_NAME[vendor]} is not connected. Connect it on the webinar's page, then press Retry.`, 'reconnect');
  const cfg = crmConfig();
  try {
    const http = crmHttp(cfg);
    const res = await withCrm(conn, (link) => ADAPTERS[vendor].upsert(http, link, { contact: x.contact, externalId: row.externalId, listId: crm.listId }), cfg, http);
    await CrmSync.updateOne({ _id: row._id, seq: row.seq }, {
      $set: { state: 'synced', externalId: res.externalId.slice(0, 100), hash: x.hash, contactStatus: x.contact.status, syncedAt: new Date(), attempts: x.attempt, nextTryAt: null },
      $unset: { lastError: 1 },
    });
    return 'synced';
  } catch (error) {
    if (!(error instanceof ConnectorError)) {
      logger.error('CRM sync failed', error as Error);
      return fail(row, w, session, `${VENDOR_NAME[vendor]} sync stopped on an error in Cue. Press Retry.`, 'failed');
    }
    if (error.kind === 'reconnect') {
      if (await markLost(conn, error.message)) logger.info('CRM connection lost', { vendor });
      return fail(row, w, session, error.message, 'reconnect');
    }
    if (error.kind === 'transient' && x.attempt < MAX_SYNC_ATTEMPTS) {
      const wait = retryWait(x.attempt, crmEnv.CRM_RETRY_SCALE);
      await CrmSync.updateOne({ _id: row._id, seq: row.seq }, { $set: { state: 'retrying', attempts: x.attempt, lastError: error.message.slice(0, 500), nextTryAt: new Date(Date.now() + wait) } });
      await enqueue(String(row._id), row.seq, x.attempt + 1, wait);
      return 'retry';
    }
    return fail(row, w, session, error.message, 'failed');
  }
}

async function fail(row: ICrmSync, w: IWebinar, session: ISession, message: string, state: 'failed' | 'reconnect'): Promise<Outcome> {
  const r = await CrmSync.updateOne({ _id: row._id, seq: row.seq }, { $set: { state, lastError: message.slice(0, 500), nextTryAt: null } });
  if (r.modifiedCount === 1) await tellHost(w, session, row.vendor, message);
  return state;
}

/** One inbox line (and email) per webinar, CRM and day, however many contacts failed. Never throws. */
async function tellHost(w: IWebinar, session: ISession, vendor: CrmVendor, message: string): Promise<void> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    await notify(String(w.userId), 'crm_sync_failed', {
      title: `Some registrants did not reach ${VENDOR_NAME[vendor]}: ${session.name}`.slice(0, 200),
      body: `${message} Open the webinar to see who and press Retry.`.slice(0, 500),
      link: `/dashboard/schedule/${String(session._id)}/registration#crm`,
      dedupeKey: `crm_sync_failed:${String(w._id)}:${vendor}:${day}`,
    });
  } catch (error) {
    logger.warn('CRM failure notice not sent', { error: (error as Error).message });
  }
}

export interface ContactRow {
  registrantId: string; name: string; email: string; state: ICrmSync['state']; status: ContactStatus | null; error: string | null; syncedAt: string | null; nextTryAt: string | null;
}

/** The host's per-contact table: where each registrant stands at the CRM. */
export async function contactsOf(w: IWebinar): Promise<{ rows: ContactRow[]; counts: Record<ICrmSync['state'], number> }> {
  const vendor = crmOf(w.crm).vendor;
  const rows = vendor ? await CrmSync.find({ webinarId: w._id, vendor }).sort({ updatedAt: -1 }).limit(5000).lean<ICrmSync[]>() : [];
  const regs = await Registrant.find({ _id: { $in: rows.map((x) => x.registrantId) } }).select('name email').lean<Array<{ _id: Id; name: string; email: string }>>();
  const byId = new Map(regs.map((x) => [String(x._id), x]));
  const counts: Record<ICrmSync['state'], number> = { pending: 0, synced: 0, retrying: 0, failed: 0, reconnect: 0 };
  const out: ContactRow[] = [];
  for (const x of rows) {
    const reg = byId.get(String(x.registrantId));
    if (!reg) continue;
    counts[x.state] += 1;
    out.push({
      registrantId: String(x.registrantId), name: reg.name, email: reg.email, state: x.state, status: x.contactStatus ?? null,
      error: x.lastError ?? null, syncedAt: x.syncedAt ? new Date(x.syncedAt).toISOString() : null, nextTryAt: x.nextTryAt ? new Date(x.nextTryAt).toISOString() : null,
    });
  }
  return { rows: out, counts };
}

/** Removes sync rows with the registrants they describe (host removal, retention purge, webinar or account deletion). */
export async function deleteCrmSyncs(filter: { registrantId?: unknown; webinarId?: unknown; sessionId?: unknown; userId?: unknown }): Promise<void> {
  await CrmSync.deleteMany(filter);
}
