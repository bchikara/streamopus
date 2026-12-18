/**
 * White label and custom domains through the real routes and the real host
 * gate (middleware/customHost.ts, routes/brandingRoutes.ts,
 * routes/webinarRoutes.ts), a real Mongo, a throwaway Redis and the fake DNS:
 *   - plan gate: white label and domains refused below Business (402);
 *     admins change it, editors cannot; a domain needs a fresh password;
 *   - domains: Cue's own hosts and bare domains refused; verify needs both the
 *     TXT and the CNAME; a domain verified by one workspace cannot be
 *     verified by another;
 *   - host gate: an unknown or pending host is refused (421); a verified one
 *     serves only its workspace's public page, never another workspace's,
 *     never sign-in or settings routes; Cookie and Authorization never reach
 *     a handler there and no Set-Cookie leaves;
 *   - TLS ask: 200 only for the verified domain, never for Cue's own hosts;
 *   - white label: the page has no badge and carries the workspace's name;
 *     the registration email has the custom domain's watch link (never the
 *     request's Host), no Cue wordmark and the sender name;
 *   - removal: the host is refused and the ask says no at once.
 *
 *   run:   npx tsx src/services/customDomains/__checks__/custom-domain-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

const OUTBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-cd-outbox-'));
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.EMAIL_OUTBOX_DIR = OUTBOX;
process.env.SSO_FAKE_DNS = 'true';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.CUSTOM_DOMAIN_TARGET = 'domains.cue-check.net';
process.env.USAGE_ENFORCE = 'false';

type Id = mongoose.Types.ObjectId;
const PASSWORD = 'CheckPass123!';
const HOST = 'live.acme-check.com';
let port = 0;

const call = (method: string, p: string, o: { token?: string; host?: string; body?: unknown; cookie?: string } = {}): Promise<Answer> => {
  const headers: Record<string, string> = { Connection: 'close' };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.host) headers.Host = o.host;
  if (o.cookie) headers.Cookie = o.cookie;
  if (o.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(JSON.stringify(o.body)));
  return request(port, method, p, { headers, body: o.body });
};

async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  const { customHostGate } = await import('../../../middleware/customHost');
  a.use((req, res, next) => { void customHostGate(req, res, next); });
  a.use(express.json());
  a.use((await import('cookie-parser')).default());
  // A probe on an allowed path: what reaches a handler, and whether a cookie it sets leaves.
  a.get('/api/webinars/public/probe-cookies', (req, res) => { res.cookie('accessToken', 'x'); res.json({ cookie: req.headers.cookie ?? null, auth: req.headers.authorization ?? null }); });
  const fake = await import('../../sso/fake/fakeIdp');
  a.use('/api/dev/fake-dns', fake.fakeDnsRouter() ?? express.Router());
  a.use('/api/auth', (await import('../../../routes/authRoutes')).default);
  a.use('/api/workspaces', (await import('../../../routes/workspaceRoutes')).default);
  const b = await import('../../../routes/brandingRoutes');
  a.use('/api/workspaces', b.brandingRouter);
  a.use('/api/custom-domains', b.customDomainRouter);
  a.use('/api/webinars', (await import('../../../routes/webinarRoutes')).default);
  a.use('/api/money', (await import('../../../routes/moneyRoutes')).default);
  return new Promise((r) => { const s = a.listen(port, '127.0.0.1', () => r(s)); });
}

interface World { owner: Id; ownerToken: string; editorToken: string; ws: Id; other: Id; otherToken: string; otherWs: Id; publicId: string; otherPublicId: string }

async function webinarIn(userId: Id, workspaceId: Id, name: string): Promise<string> {
  const { Project } = await import('../../../models/Project');
  const Session = (await import('../../../models/Session')).default;
  const Webinar = (await import('../../../models/Webinar')).default;
  const show = await Project.create({ userId, workspaceId, name: `${name} show` });
  const sid = new mongoose.Types.ObjectId();
  await Session.collection.insertOne({ _id: sid, shareToken: String(sid), userId, projectId: show._id, name, date: new Date(Date.now() + 3 * 86_400_000), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'scheduled' });
  const w = await Webinar.create({ userId, sessionId: sid });
  return w.publicId;
}

async function world(): Promise<World> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const mk = (email: string, name: string) => User.create({ email, name, password: PASSWORD, provider: 'local', emailVerified: true });
  const [o, e, x] = await Promise.all([mk('owner@acme.io', 'Olive Owner'), mk('ed@acme.io', 'Ed Editor'), mk('other@else.io', 'Oscar Other')]);
  const ws = await Workspace.create({ name: 'Acme', ownerId: o._id, members: [{ userId: o._id, role: 'owner' }, { userId: e._id, role: 'editor' }] });
  const otherWs = await Workspace.create({ name: 'Else', ownerId: x._id, members: [{ userId: x._id, role: 'owner' }] });
  await User.updateMany({ _id: { $in: [o._id, e._id] } }, { $set: { currentWorkspaceId: ws._id } });
  await User.updateOne({ _id: x._id }, { $set: { currentWorkspaceId: otherWs._id, plan: 'business' } });
  const t = async (email: string) => {
    const r = await call('POST', '/api/auth/signin', { body: { email, password: PASSWORD } });
    return String((r.body.data as { accessToken?: string } | undefined)?.accessToken ?? '');
  };
  return {
    owner: o._id as Id, ownerToken: await t('owner@acme.io'), editorToken: await t('ed@acme.io'), ws: ws._id as Id,
    other: x._id as Id, otherToken: await t('other@else.io'), otherWs: otherWs._id as Id,
    publicId: await webinarIn(o._id as Id, ws._id as Id, 'Acme Launch'), otherPublicId: await webinarIn(x._id as Id, otherWs._id as Id, 'Else Event'),
  };
}

const branding = (a: Answer) => (a.body.branding ?? {}) as { domains?: Array<{ id: string; host: string; verified: boolean; records: Array<{ type: string; name: string; value: string }> }>; whiteLabel?: { on: boolean } };

async function planAndRoles(w: World): Promise<void> {
  const base = `/api/workspaces/${w.ws}/branding`;
  const off = await call('PUT', `${base}/white-label`, { token: w.ownerToken, body: { on: true } });
  check(off.status === 402 && off.body.code === 'plan', 'plan: white label refused on Free', off.body);
  const add = await call('POST', `${base}/domains`, { token: w.ownerToken, body: { host: HOST } });
  check(add.status === 402, 'plan: a domain refused on Free', add.body);
  check((await call('GET', base, { token: w.editorToken })).status === 403, 'roles: an editor cannot read it');
  const User = (await import('../../../models/User')).default;
  await User.updateOne({ _id: w.owner }, { $set: { plan: 'business' } });
  const on = await call('PUT', `${base}/white-label`, { token: w.ownerToken, body: { on: true, senderName: 'Acme Live\r\nBcc: x@y.z' } });
  check(on.status === 200 && branding(on).whiteLabel?.on === true, 'plan: white label on for Business', on.body);
}

async function domains(w: World): Promise<string> {
  const base = `/api/workspaces/${w.ws}/branding/domains`;
  for (const bad of ['acme-check.com', 'localhost', 'x.localhost:3000', 'domains.cue-check.net', 'a.domains.cue-check.net', 'live.acme.test']) {
    const r = await call('POST', base, { token: w.ownerToken, body: { host: bad } });
    check(r.status === 400, `domains: ${bad} refused`, r.body);
  }
  const { generateAccessToken } = await import('../../../utils/jwt');
  const User = (await import('../../../models/User')).default;
  const stale = generateAccessToken((await User.findById(w.owner))!, new Date(Date.now() - 60 * 60_000));
  const nosudo = await call('POST', base, { token: stale, body: { host: HOST } });
  check(nosudo.status === 403 && nosudo.body.code === 'reauth', 'domains: adding needs a fresh password', nosudo.body);
  const add = await call('POST', base, { token: w.ownerToken, body: { host: `https://${HOST.toUpperCase()}/` } });
  const d = branding(add).domains?.[0];
  check(add.status === 200 && d?.host === HOST && !d.verified, 'domains: added, pending', add.body);
  check(Boolean(d?.records.some((r) => r.type === 'CNAME' && r.value === 'domains.cue-check.net')) && Boolean(d?.records.some((r) => r.type === 'TXT' && r.name === `_cue-verification.${HOST}`)), 'domains: CNAME and TXT records shown');
  check((await call('GET', '/api/webinars/public/probe-cookies', { host: HOST })).status === 421, 'gate: a pending host is refused');
  const txt = d?.records.find((r) => r.type === 'TXT');
  await call('POST', '/api/dev/fake-dns', { body: { name: txt?.name, value: txt?.value } });
  const half = await call('POST', `${base}/${d?.id}/verify`, { token: w.ownerToken });
  check(half.status === 409 && /CNAME/.test(String(half.body.message)), 'verify: TXT alone is not enough', half.body);
  await call('POST', '/api/dev/fake-dns', { body: { type: 'CNAME', name: HOST, value: 'domains.cue-check.net.' } });
  const ok = await call('POST', `${base}/${d?.id}/verify`, { token: w.ownerToken });
  check(ok.status === 200 && branding(ok).domains?.[0]?.verified === true, 'verify: TXT and CNAME verify it', ok.body);
  // Another workspace (also Business) proving the same name loses.
  const theirs = await call('POST', `/api/workspaces/${w.otherWs}/branding/domains`, { token: w.otherToken, body: { host: HOST } });
  check(theirs.status === 409 && theirs.body.code === 'taken', 'domains: a verified name cannot be claimed again', theirs.body);
  return String(d?.id);
}

async function gate(w: World): Promise<void> {
  check((await call('GET', '/api/webinars/public/probe-cookies', { host: 'nobody.example-unknown.com' })).status === 421, 'gate: an unknown host is refused');
  const probe = await call('GET', '/api/webinars/public/probe-cookies', { host: HOST, cookie: 'accessToken=abc; refreshToken=def', token: w.ownerToken });
  check(probe.status === 200 && probe.body.cookie === null && probe.body.auth === null, 'gate: no Cookie or Authorization reaches a handler', probe.body);
  check(!probe.headers['set-cookie'], 'gate: no Set-Cookie leaves a custom host', probe.headers['set-cookie']);
  const own = await call('GET', '/api/webinars/public/probe-cookies', { cookie: 'accessToken=abc' });
  check(own.body.cookie === 'accessToken=abc' && Boolean(own.headers['set-cookie']), 'gate: Cue\'s own host is unchanged');
  for (const p of ['/api/auth/signin', '/api/workspaces', `/api/workspaces/${w.ws}/branding`, '/api/custom-domains/tls-ask?domain=x', '/api/dev/fake-dns']) {
    const r = await call(p === '/api/auth/signin' ? 'POST' : 'GET', p, { host: HOST, body: p === '/api/auth/signin' ? { email: 'owner@acme.io', password: PASSWORD } : undefined });
    check(r.status === 404 && !r.headers['set-cookie'], `gate: ${p} not reachable on a custom host`, r.status);
  }
  const page = await call('GET', `/api/webinars/public/${w.publicId}`, { host: HOST });
  const p = page.body.page as { title?: string; badge?: { show: boolean }; whiteLabel?: { name: string } | null; brand?: { name: string } } | undefined;
  check(page.status === 200 && p?.title === 'Acme Launch', 'gate: the workspace\'s own page is served', page.body);
  check(p?.badge?.show === false && p?.whiteLabel?.name === 'Acme' && p?.brand?.name === 'Acme', 'white label: no badge, the workspace\'s name', p);
  const theirs = await call('GET', `/api/webinars/public/${w.otherPublicId}`, { host: HOST });
  check(theirs.status === 404, 'gate: another workspace\'s page is not served on this domain', theirs.status);
  const reg = await call('POST', `/api/webinars/public/${w.otherPublicId}/register`, { host: HOST, body: { name: 'X', email: 'x@else.io', consent: true } });
  check(reg.status === 404, 'gate: no registering for another workspace\'s event on this domain', reg.status);
  const plain = await call('GET', `/api/webinars/public/${w.otherPublicId}`);
  const pp = plain.body.page as { badge?: { show: boolean }; whiteLabel?: unknown } | undefined;
  check(plain.status === 200 && pp?.whiteLabel === null && pp?.badge?.show === true, 'white label: another workspace keeps Cue\'s look');
}

/** The event's calendar file, certificates and tip or member checkouts follow the same rule as its page: never another workspace's on this domain. */
async function crossTenant(w: World): Promise<void> {
  const Webinar = (await import('../../../models/Webinar')).default;
  const Certificate = (await import('../../../models/Certificate')).default;
  const CreatorMoney = (await import('../../../models/CreatorMoney')).default;
  check((await call('GET', `/api/webinars/public/${w.publicId}/event.ics`, { host: HOST })).status === 200, 'cross: the workspace\'s own calendar file is served');
  check((await call('GET', `/api/webinars/public/${w.otherPublicId}/event.ics`, { host: HOST })).status === 404, 'cross: another workspace\'s calendar file is not');
  const theirs = await Webinar.findOne({ publicId: w.otherPublicId }).lean<{ _id: Id; sessionId: Id }>();
  await Certificate.create({ webinarId: theirs?._id, sessionId: theirs?.sessionId, userId: w.other, code: 'CUE-AB12-CD34-EF56', name: 'Pat Attendee', event: 'Else Event', issuer: 'Else', eventAt: Date.now(), minutes: 30, issuedAt: new Date(), via: 'live' });
  check((await call('GET', '/api/webinars/certificates/CUE-AB12-CD34-EF56')).status === 200, 'cross: a certificate verifies on Cue\'s own host');
  for (const p of ['/api/webinars/certificates/CUE-AB12-CD34-EF56', '/api/webinars/certificates/CUE-AB12-CD34-EF56/pdf']) {
    check((await call('GET', p, { host: HOST })).status === 404, `cross: another workspace's certificate is not served on this domain (${p.endsWith('pdf') ? 'pdf' : 'verify'})`);
  }
  const money = await CreatorMoney.create({ userId: w.other });
  const tip = await call('POST', `/api/money/public/${money.publicId}/tips`, { host: HOST, body: { amount: 500 } });
  const join = await call('POST', `/api/money/public/${money.publicId}/members`, { host: HOST, body: { tierId: 'x', email: 'fan@else.io' } });
  check(tip.status === 404 && join.status === 404, 'cross: no tip or membership checkout for another workspace\'s creator on this domain', { tip: tip.status, join: join.status });
  const home = await call('POST', `/api/money/public/${money.publicId}/tips`, { body: { amount: 500 } });
  check(home.status !== 404, 'cross: the same tip request on Cue\'s own host reaches the tip code', home.status);
}

function latestMail(): { to: string; html: string; text: string; fromName?: string } | null {
  const files = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).map((f) => path.join(OUTBOX, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] ? JSON.parse(fs.readFileSync(files[0], 'utf8')) as { to: string; html: string; text: string; fromName?: string } : null;
}

async function email(w: World): Promise<void> {
  // A Host header naming somewhere else never becomes a link: the email's links come from the verified record.
  const r = await call('POST', `/api/webinars/public/${w.publicId}/register`, { host: HOST, body: { name: 'Vera Viewer', email: 'vera@viewer.io', consent: true } });
  check(r.status === 201 && String(r.body.watchUrl).startsWith(`https://${HOST}/watch/`), 'links: the watch link is on the verified domain', r.body);
  const m = latestMail();
  check(Boolean(m) && m!.to === 'vera@viewer.io', 'email: confirmation written');
  check(Boolean(m?.html.includes(`https://${HOST}/watch/`)) && !m!.html.includes('localhost:3000'), 'email: links on the custom domain');
  check(!/>Cue</.test(m?.html ?? '') && !/\bCue\b/.test(m?.text ?? ''), 'email: no Cue branding', m?.text);
  check(m?.fromName === 'Acme Live Bcc: x y.z', 'email: sender name, cleaned', m?.fromName);
  const viaOwn = await call('POST', `/api/webinars/public/${w.publicId}/register`, { host: 'evil.attacker-host.com', body: { name: 'Eve', email: 'eve@viewer.io', consent: true } });
  check(viaOwn.status === 421, 'links: a forged Host never reaches the handler');
}

async function askAndRemove(w: World, domainId: string): Promise<void> {
  check((await call('GET', `/api/custom-domains/tls-ask?domain=${HOST}`)).status === 200, 'ask: yes for the verified domain');
  for (const name of ['nobody.example-unknown.com', 'localhost', 'live.acme-check.com.evil.io', '']) {
    check((await call('GET', `/api/custom-domains/tls-ask?domain=${encodeURIComponent(name)}`)).status === 404, `ask: no for "${name}"`);
  }
  const del = await call('DELETE', `/api/workspaces/${w.ws}/branding/domains/${domainId}`, { token: w.ownerToken });
  check(del.status === 200 && (branding(del).domains ?? []).length === 0, 'remove: gone', del.body);
  check((await call('GET', `/api/custom-domains/tls-ask?domain=${HOST}`)).status === 404, 'remove: the ask says no at once');
  check((await call('GET', `/api/webinars/public/${w.publicId}`, { host: HOST })).status === 421, 'remove: the host is refused at once');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  port = await freePort();
  process.env.PUBLIC_API_URL = `http://127.0.0.1:${port}`;
  process.env.MONGODB_URI = await openCheckDb('custom-domain');
  const server = await app();
  try {
    const w = await world();
    await planAndRoles(w);
    const id = await domains(w);
    await gate(w);
    await crossTenant(w);
    await email(w);
    await askAndRemove(w, id);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await closeCheckDb();
    redis.kill();
    fs.rmSync(OUTBOX, { recursive: true, force: true });
  }
  finish();
}

void main();
