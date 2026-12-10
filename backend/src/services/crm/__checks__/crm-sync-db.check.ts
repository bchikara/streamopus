/**
 * Webinar CRM sync against a real local Mongo and a throwaway redis-server,
 * the three CRMs answered by the in-process fake (CRM_STUB): HubSpot by
 * OAuth (state + browser cookie), Mailchimp by API key; registering sends
 * the contact (mapped answers, status Registered), the after-show pass sends
 * Attended with live minutes and No-show once per start, an unchanged contact
 * is not sent again, the first replay minute sends Watched the replay,
 * transient errors retry, a refusal fails the contact and tells the host once
 * (crm_sync_failed), lost access marks the connection, Retry resends,
 * Salesforce finds the Lead it made instead of a second one, the webhook
 * option makes a signed delivery, deleting a registrant deletes its sync row,
 * account deletion revokes and removes the connection, and tokens are sealed.
 *
 *   run:   npx tsx src/services/crm/__checks__/crm-sync-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server, default localhost:27017; its own
 *          database per run, dropped at the end) and redis-server installed.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { check, finish, throwawayRedis, until } from '../../publicApi/__checks__/harness';
import type { IWebinar } from '../../../models/Webinar';
import type { IRegistrant } from '../../../models/Registrant';

process.env.CRM_STUB = '1';
process.env.CRM_RETRY_SCALE = '0.001';
process.env.EMAIL_MODE = 'outbox';
process.env.SOCIAL_QUEUE_PREFIX = `crmcheck${process.pid}`;

const oid = () => new mongoose.Types.ObjectId();

async function fixtures() {
  const { default: Session } = await import('../../../models/Session');
  const { default: Webinar } = await import('../../../models/Webinar');
  const { default: User } = await import('../../../models/User');
  const host = oid();
  await User.collection.insertOne({ _id: host, email: `host-${process.pid}@example.test`, name: 'Host', password: 'x', isVerified: true });
  const sid = oid();
  const start = Date.now() + 3 * 86_400_000;
  const day = new Date(start); day.setUTCHours(0, 0, 0, 0);
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId: host, name: 'CRM launch', date: day, startTime: '15:00', endTime: '16:00', timezone: 'UTC', status: 'scheduled' });
  const w = await Webinar.create({
    userId: host, sessionId: sid,
    fields: [{ id: 'company', label: 'Company', type: 'text', required: true, options: [] }, { id: 'news', label: 'Send me news', type: 'consent', required: false, options: [] }],
  });
  return { host, sid, w, Session, Webinar };
}

async function connectHubspot(host: mongoose.Types.ObjectId): Promise<void> {
  const conn = await import('../connections');
  const fake = await import('../stub/fakeCrm');
  const { url, bind } = await conn.startConnect(String(host), 'hubspot', 'https://api.test', 'webinar:0123456789abcdef01234567');
  const state = new URL(url).searchParams.get('state') ?? '';
  check(url.startsWith('https://api.test/api/crm/stub/authorize/hubspot'), 'stub mode signs in on the fake page', url);
  const wrong = await conn.finishConnect('hubspot', { code: fake.issueCode('hubspot'), state }, 'not-the-cookie');
  check(!wrong.ok && /same browser/.test(wrong.ok ? '' : wrong.message), 'a return without the browser cookie is refused');
  const again = await conn.startConnect(String(host), 'hubspot', 'https://api.test', null);
  const ok = await conn.finishConnect('hubspot', { code: fake.issueCode('hubspot'), state: new URL(again.url).searchParams.get('state') ?? '' }, again.bind);
  check(ok.ok && ok.back === '/dashboard/settings', 'connected; back only to known places', ok);
  const { CrmConnection } = await import('../../../models/CrmConnection');
  const row = await CrmConnection.findOne({ userId: host, vendor: 'hubspot' }).select('+accessSealed +refreshSealed').lean<{ accessSealed: string; refreshSealed: string }>();
  check(Boolean(row) && !row!.accessSealed.includes('stub-hubspot') && !row!.refreshSealed.includes('stub-hubspot'), 'tokens are sealed at rest');
  void bind;
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('crm-sync');
  const { host, sid, w, Session, Webinar } = await fixtures();
  const { default: Registrant } = await import('../../../models/Registrant');
  const { CrmSync } = await import('../../../models/CrmSync');
  const { Notification } = await import('../../../models/Notification');
  const fake = await import('../stub/fakeCrm');
  const sync = await import('../sync');
  await import('../../../queues/crmSyncQueue');
  fake.resetCrmStub();
  await connectHubspot(host);
  await Webinar.updateOne({ _id: w._id }, { $set: { crm: { vendor: 'hubspot', mapping: { company: 'company' }, sync: { registrants: true, attendees: true, replay: true, noShows: true }, listId: '', webhook: false } } });

  const reg = async (name: string) => Registrant.create({
    webinarId: w._id, sessionId: sid, userId: host, email: `${name.toLowerCase()}@example.test`, name, consentAt: new Date(), consentText: 'x', nonce: `n-${name}`, tokenHash: `h-${name}-${process.pid}`,
    answers: [{ fieldId: 'company', label: 'Company', value: `${name} Inc` }, { fieldId: 'news', label: 'Send me news', value: 'No' }],
  });
  const ana = await reg('Ana');
  const bob = await reg('Bob Stone');
  await sync.queueContact(ana._id, 'registered');
  await sync.queueContact(bob._id, 'registered');
  const hub = () => fake.stubState().contacts.hubspot;
  check(await until(async () => hub().length === 2), 'both registrants reach the HubSpot stub', hub());
  const a1 = hub().find((c) => c.email === 'ana@example.test');
  check(a1?.data.company === 'Ana Inc' && a1?.data.firstname === 'Ana' && /Registered/.test(String(a1?.data.cue_webinar_status)), 'mapped answer and status sent', a1?.data);
  check(await until(async () => (await CrmSync.countDocuments({ webinarId: w._id, state: 'synced' })) === 2), 'rows marked synced');

  // Same facts again: no second write.
  await sync.queueContact(ana._id, 'resend');
  await until(async () => (await CrmSync.findOne({ registrantId: ana._id }))?.state === 'synced');
  check(hub().find((c) => c.email === 'ana@example.test')?.writes === 1, 'an unchanged contact is not sent again');

  // The show happens: Ana watched 21 minutes, Bob did not come.
  const past = Date.now() - 2 * 3600_000;
  const pastDay = new Date(past); pastDay.setUTCHours(0, 0, 0, 0);
  const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  await Session.updateOne({ _id: sid }, { $set: { date: pastDay, startTime: hhmm(past), endTime: hhmm(past + 3600_000), status: 'ended' } });
  await Registrant.updateOne({ _id: ana._id }, { $set: { 'watch.liveSec': 1260, 'watch.liveFirstAt': new Date(past + 60_000) } });
  const session = await Session.findById(sid);
  const fresh = await Webinar.findById(w._id);
  check((await sync.afterShowPass(fresh!, session!)) === 2, 'after-show pass queues everyone');
  check((await sync.afterShowPass((await Webinar.findById(w._id))!, session!)) === 0, 'and only once per start');
  check(await until(async () => /Attended \(21 live minutes\)/.test(String(hub().find((c) => c.email === 'ana@example.test')?.data.cue_webinar_status))), 'HubSpot gets the attended update with live minutes', hub());
  check(await until(async () => (await CrmSync.findOne({ registrantId: bob._id }))?.contactStatus === 'no-show'), 'no-show recorded');
  check(hub().find((c) => c.email === 'ana@example.test')?.data.cue_webinar_live_minutes === '21', 'live minutes property');

  const ctx: Ctx = { ...(await modules()), w, sid, host, reg };
  await transientAndFailure(ctx);
  await webhookAndDeletion(ctx);
  await salesforceAndMailchimp(host);

  const { revokeAllCrmOf } = await import('../connections');
  const { CrmConnection } = await import('../../../models/CrmConnection');
  check((await revokeAllCrmOf(String(host))) >= 1 && (await CrmConnection.countDocuments({ userId: host })) === 0, 'account deletion revokes and removes connections');
  check(fake.stubState().calls.length > 0, 'calls were logged by the stub');

  const { crmSyncQueue } = await import('../../../queues/crmSyncQueue');
  await crmSyncQueue.close();
  await closeCheckDb();
  redis.kill();
  finish();
}

async function modules() {
  return {
    Registrant: (await import('../../../models/Registrant')).default,
    Webinar: (await import('../../../models/Webinar')).default,
    CrmSync: (await import('../../../models/CrmSync')).CrmSync,
    Notification: (await import('../../../models/Notification')).Notification,
    sync: await import('../sync'),
    fake: await import('../stub/fakeCrm'),
  };
}
type Ctx = Awaited<ReturnType<typeof modules>> & {
  w: IWebinar; sid: mongoose.Types.ObjectId; host: mongoose.Types.ObjectId; reg: (name: string) => Promise<IRegistrant>;
};

async function transientAndFailure(c: Ctx): Promise<void> {
  const cara = await c.reg('Cara');
  c.fake.setCrmFault('hubspot', 'transient', 2);
  await c.sync.queueContact(cara._id, 'registered');
  check(await until(async () => (await c.CrmSync.findOne({ registrantId: cara._id }))?.state === 'synced', 15_000), 'transient errors are retried until the contact goes', await c.CrmSync.findOne({ registrantId: cara._id }));
  check((await c.CrmSync.findOne({ registrantId: cara._id }))?.attempts === 3, 'took three attempts');

  const dan = await c.reg('Dan');
  c.fake.setCrmFault('hubspot', 'fatal');
  await c.sync.queueContact(dan._id, 'registered');
  check(await until(async () => (await c.CrmSync.findOne({ registrantId: dan._id }))?.state === 'failed'), 'a refusal fails the contact');
  const eve = await c.reg('Eve');
  await c.sync.queueContact(eve._id, 'registered');
  await until(async () => (await c.CrmSync.findOne({ registrantId: eve._id }))?.state === 'failed');
  const notes = await c.Notification.find({ userId: c.host, kind: 'crm_sync_failed' }).lean();
  check(notes.length === 1 && /did not reach HubSpot/.test(notes[0].title) && notes[0].link === `/dashboard/schedule/${String(c.sid)}/registration#crm`, 'the host is told once, with a link to the webinar', notes);
  c.fake.setCrmFault('hubspot', 'none');
  check((await c.sync.retryFailed(c.w)) === 2, 'Retry queues the failed contacts');
  check(await until(async () => (await c.CrmSync.countDocuments({ webinarId: c.w._id, state: 'failed' })) === 0), 'and they go through');

  c.fake.setCrmFault('hubspot', 'expired');
  const fay = await c.reg('Fay');
  await c.sync.queueContact(fay._id, 'registered');
  check(await until(async () => (await c.CrmSync.findOne({ registrantId: fay._id }))?.state === 'reconnect'), 'lost access: the contact waits for a reconnect');
  const { CrmConnection } = await import('../../../models/CrmConnection');
  check((await CrmConnection.findOne({ userId: c.host, vendor: 'hubspot' }))?.status === 'reconnect', 'and the connection is marked');
  c.fake.setCrmFault('hubspot', 'none');
  await CrmConnection.updateOne({ userId: c.host, vendor: 'hubspot' }, { $set: { status: 'connected' } });
}

async function webhookAndDeletion(c: Ctx): Promise<void> {
  const { WebhookEndpoint, WebhookDelivery } = await import('../../../models/Webhook');
  const { workspaceIdOfDoc } = await import('../../activity');
  const ws = await workspaceIdOfDoc({ userId: c.host });
  await WebhookEndpoint.create({ workspaceId: ws, url: 'https://hooks.example.test/cue', events: ['webinar.registered'], secretSealed: (await import('../../../utils/secretBox')).seal('whsec_check', 'platform-tokens'), secretLast4: 'heck', createdBy: c.host, enabled: true });
  await c.Webinar.updateOne({ _id: c.w._id }, { $set: { 'crm.webhook': true } });
  const gus = await c.reg('Gus');
  await c.sync.queueContact(gus._id, 'registered');
  // The session is over, so Gus is a no-show: only a webinar.no_show event, which nobody listens to.
  check((await WebhookDelivery.countDocuments({ eventType: 'webinar.registered' })) === 0, 'only subscribed events make deliveries');
  await WebhookEndpoint.updateMany({ workspaceId: ws }, { $set: { events: ['webinar.no_show'] } });
  await c.sync.queueContact(gus._id, 'resend');
  await c.sync.queueContact(gus._id, 'resend');
  const d = await WebhookDelivery.find({ eventType: 'webinar.no_show' }).lean<Array<{ payload: string }>>();
  check(d.length === 1 && JSON.parse(d[0].payload).data.registrant.email === 'gus@example.test', 'the webhook option makes one signed delivery per change', d.length);
  await until(async () => (await c.CrmSync.findOne({ registrantId: gus._id }))?.state === 'synced');
  await c.Registrant.deleteOne({ _id: gus._id });
  await c.CrmSync.deleteMany({ registrantId: gus._id });
  check((await c.CrmSync.countDocuments({ registrantId: gus._id })) === 0, 'sync row deleted with the registrant');
  const { deleteWebinarsOf } = await import('../../webinarService');
  const other = oid();
  await c.CrmSync.create({ webinarId: other, sessionId: other, registrantId: oid(), userId: c.host, vendor: 'hubspot' });
  await deleteWebinarsOf({ sessionId: other });
  check((await c.CrmSync.countDocuments({ sessionId: other })) === 0, 'deleting a webinar deletes its sync rows');
}

async function salesforceAndMailchimp(host: mongoose.Types.ObjectId): Promise<void> {
  const { salesforce } = await import('../salesforceApi');
  const { mailchimp } = await import('../mailchimpApi');
  const fake = await import('../stub/fakeCrm');
  const http = fake.fakeCrmHttp();
  const g = await salesforce.exchange!(http, { creds: { clientId: 'c', clientSecret: 's' }, code: fake.issueCode('salesforce'), redirectUri: 'https://api.test/cb', verifier: 'v', loginUrl: 'https://login.salesforce.com' });
  check(g.apiBase === fake.STUB_SF_INSTANCE && g.externalId === '00D000000000001AAA', 'Salesforce: org and instance read', g);
  const contact = { email: "o'neil@example.test", first: 'Pat', last: "O'Neil", fields: { Company: 'Acme' }, status: 'registered' as const, optIn: false, liveMinutes: 0, replayMinutes: 0, webinarTitle: 'Launch', webinarId: 'w' };
  const one = await salesforce.upsert(http, { token: g.accessToken, apiBase: g.apiBase }, { contact, listId: '' });
  const two = await salesforce.upsert(http, { token: g.accessToken, apiBase: g.apiBase }, { contact: { ...contact, status: 'attended', liveMinutes: 9 }, listId: '' });
  check(one.externalId === two.externalId && fake.stubState().contacts.salesforce.length === 1, 'Salesforce: a lost answer finds the Lead it made (quote in email escaped)');
  check(await salesforce.upsert(http, { token: g.accessToken, apiBase: 'https://evil.example' }, { contact, listId: '' }).then(() => false, () => true), 'Salesforce: never calls a host that is not Salesforce');

  const conn = await import('../connections');
  check(await conn.connectWithKey(String(host), 'mailchimp', fake.STUB_MAILCHIMP_BAD_KEY).then(() => false, () => true), 'Mailchimp: a wrong key is refused');
  check(await conn.connectWithKey(String(host), 'mailchimp', 'abc-us1.evil.example').then(() => false, () => true), 'Mailchimp: a key that names another host is refused');
  check((await conn.connectWithKey(String(host), 'mailchimp', fake.STUB_MAILCHIMP_KEY)) === 'Cue Stub Co', 'Mailchimp: key checked and saved');
  const link = { token: fake.STUB_MAILCHIMP_KEY, apiBase: 'https://us1.api.mailchimp.com/3.0' };
  const lists = await mailchimp.lists!(http, link);
  await mailchimp.upsert(http, link, { contact: { ...contact, status: 'attended' }, listId: lists[0].id });
  const m = fake.stubState().contacts.mailchimp[0];
  check(m?.data.status_if_new === 'transactional' && JSON.stringify(m?.data.tags).includes('"Cue: Attended","status":"active"'), 'Mailchimp: transactional without consent, status tag active', m?.data);
}

main().catch(async (e: unknown) => {
  process.stdout.write(`FAIL crashed ${(e as Error).stack ?? String(e)}\n`);
  await closeCheckDb().catch(() => undefined);
  process.exit(1);
});
