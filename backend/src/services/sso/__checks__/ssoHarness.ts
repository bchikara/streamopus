import http from 'node:http';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { check, request, type Answer } from '../../publicApi/__checks__/harness';

/**
 * Shared by the SAML and SCIM db checks (saml-db.check.ts, scim-db.check.ts):
 * a cookie-keeping browser, the app with the routes under test and both fake
 * identity providers, a team workspace with a verified domain and a working
 * SAML connection through the fake SAML IdP.
 */

type Id = mongoose.Types.ObjectId;
export const PASSWORD = 'CheckPass123!';
const UA = 'Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36';
export const state = { port: 0 };

export class Browser {
  jar = new Map<string, string>();
  take<T extends { headers: http.IncomingHttpHeaders }>(a: T): T {
    for (const c of ([] as string[]).concat(a.headers['set-cookie'] ?? [])) {
      const [pair] = c.split(';');
      const [k, ...v] = pair.split('=');
      const val = v.join('=');
      if (!val || /expires=Thu, 01 Jan 1970/i.test(c)) this.jar.delete(k); else this.jar.set(k, val);
    }
    return a;
  }
  cookie(): Record<string, string> { return this.jar.size ? { Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}; }
  async call(method: string, p: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer> {
    const headers: Record<string, string> = { Connection: 'close', 'user-agent': UA, ...this.cookie(), ...opts.headers };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(JSON.stringify(opts.body)));
    return this.take(await request(state.port, method, p, { headers, body: opts.body }));
  }
  /** A form post (the IdP's page posting to the ACS); answers status and Location. */
  postForm(p: string, form: Record<string, string>, origin?: string): Promise<{ status: number; location: string; headers: http.IncomingHttpHeaders }> {
    const body = new URLSearchParams(form).toString();
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: state.port, method: 'POST', path: p,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(Buffer.byteLength(body)), Connection: 'close', ...this.cookie(), ...(origin ? { Origin: origin } : {}) },
      }, (res) => { res.resume(); res.on('end', () => resolve(this.take({ status: res.statusCode ?? 0, location: String(res.headers.location ?? ''), headers: res.headers }))); });
      req.on('error', reject);
      req.end(body);
    });
  }
}

export const tokenOf = (a: Answer): string => String((a.body.data as { accessToken?: string } | undefined)?.accessToken ?? a.body.accessToken ?? '');
export const signIn = (b: Browser, email: string) => b.call('POST', '/api/auth/signin', { body: { email, password: PASSWORD } });
export const fakeSamlNext = (body: Record<string, unknown>) => request(state.port, 'POST', '/api/dev/fake-saml/next', { body });
export const settle = () => new Promise((r) => setTimeout(r, 300));

/** Clears the throwaway Redis's sign-in limiter windows (many sign-ins from one address in a check). */
export async function clearLimits(): Promise<void> {
  const Redis = (await import('ioredis')).default;
  const r = new Redis({ host: '127.0.0.1', port: Number(process.env.REDIS_PORT), lazyConnect: true });
  await r.connect();
  const keys = (await r.keys('*')).filter((k) => !k.startsWith('saml:seen:'));
  if (keys.length) await r.del(...keys);
  r.disconnect();
}

/** Follows the IdP: the AuthnRequest page to the auto-posting form; returns its action and SAMLResponse. */
export async function throughSamlIdp(url: string): Promise<{ action: string; SAMLResponse: string }> {
  const u = new URL(url);
  const page = await request(state.port, 'GET', `${u.pathname}${u.search}`);
  const html = String(page.body.raw ?? '');
  const action = /action="([^"]+)"/.exec(html)?.[1] ?? '';
  const SAMLResponse = /name="SAMLResponse" value="([^"]+)"/.exec(html)?.[1] ?? '';
  return { action: action ? new URL(action).pathname : '', SAMLResponse };
}

export interface SamlRun { acs: { status: number; location: string }; callback?: Answer; response: string; acsPath: string }

/** Start -> IdP -> ACS -> callback, like a browser. `post` replaces the posted response (replay). */
export async function samlSignIn(b: Browser, email: string, next: Record<string, unknown> = {}, opts: { token?: string; post?: string; start?: string } = {}): Promise<SamlRun> {
  const start = opts.start ? { status: 200, body: { url: opts.start } } : await b.call('POST', '/api/auth/sso/start', { body: { email } });
  if (start.status !== 200) return { acs: { status: start.status, location: '' }, response: '', acsPath: '', callback: start as Answer };
  await fakeSamlNext({ email, ...next });
  const idp = await throughSamlIdp(String(start.body.url));
  const response = opts.post ?? idp.SAMLResponse;
  const acs = await b.postForm(idp.action, { SAMLResponse: response }, 'https://idp.example.org');
  const back = new URL(acs.location || 'http://x/');
  if (!back.searchParams.get('code')) return { acs, response, acsPath: idp.action };
  const callback = await b.call('POST', '/api/auth/sso/callback', { token: opts.token, body: { code: back.searchParams.get('code'), state: back.searchParams.get('state') } });
  return { acs, callback, response, acsPath: idp.action };
}

export const acsError = (r: SamlRun): string => new URL(r.acs.location || 'http://x/').searchParams.get('error') ?? '';

export async function app(): Promise<Server> {
  const express = (await import('express')).default;
  const a = express();
  a.set('trust proxy', false);
  a.use('/scim/v2', (await import('../../../routes/scimRoutes')).default);
  a.use(express.json());
  a.use(express.urlencoded({ extended: true }));
  a.use((await import('cookie-parser')).default());
  a.use((await import('../../../middleware/noOperators')).noOperators);
  a.use((await import('../../../middleware/requestOrigin')).requestOrigin);
  a.use((await import('../../../middleware/origin')).rejectCrossSite);
  const oidc = await import('../fake/fakeIdp');
  const saml = await import('../fake/fakeSaml');
  a.use('/api/dev/fake-oidc', oidc.fakeOidcRouter() ?? express.Router());
  a.use('/api/dev/fake-dns', oidc.fakeDnsRouter() ?? express.Router());
  a.use('/api/dev/fake-saml', saml.fakeSamlRouter() ?? express.Router());
  a.use('/api/auth', (await import('../../../routes/authRoutes')).default);
  a.use('/api/workspaces', (await import('../../../routes/workspaceRoutes')).default);
  return new Promise((r) => { const s = a.listen(state.port, '127.0.0.1', () => r(s)); });
}

export interface Team { owner: Id; ownerToken: string; admin: Id; adminToken: string; ws: Id; domainId: string }

/** A team workspace with owner and admin on `domain`, the domain verified through the routes (fake DNS). */
export async function team(name: string, domain: string): Promise<Team> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const mk = (email: string, n: string) => User.create({ email, name: n, password: PASSWORD, provider: 'local', emailVerified: true });
  const [o, a] = await Promise.all([mk(`owner@${domain}`, `${name} Owner`), mk(`admin@${domain}`, `${name} Admin`)]);
  const ws = await Workspace.create({ name, ownerId: o._id, members: [{ userId: o._id, role: 'owner' }, { userId: a._id, role: 'admin' }] });
  await User.updateMany({ _id: { $in: [o._id, a._id] } }, { $set: { currentWorkspaceId: ws._id } });
  const ownerToken = tokenOf(await signIn(new Browser(), `owner@${domain}`));
  const adminToken = tokenOf(await signIn(new Browser(), `admin@${domain}`));
  const b = new Browser();
  const add = await b.call('POST', `/api/workspaces/${ws._id}/sso/domains`, { token: ownerToken, body: { domain } });
  const dom = ((add.body.sso as { domains?: Array<{ id: string; txt: { name: string; value: string } }> } | undefined)?.domains ?? [])[0];
  await request(state.port, 'POST', '/api/dev/fake-dns', { body: { name: dom?.txt.name, value: dom?.txt.value } });
  const ok = await b.call('POST', `/api/workspaces/${ws._id}/sso/domains/${dom?.id}/verify`, { token: ownerToken });
  check(ok.status === 200, `${name}: domain ${domain} verified`, ok.body);
  return { owner: o._id as Id, ownerToken, admin: a._id as Id, adminToken, ws: ws._id as Id, domainId: String(dom?.id) };
}

/** A SAML connection to the fake IdP from its metadata address, tested and turned on. */
export async function samlConnection(t: Team, defaultRole = 'editor'): Promise<void> {
  const b = new Browser();
  const base = `/api/workspaces/${t.ws}/sso`;
  const put = await b.call('PUT', base, { token: t.ownerToken, body: { protocol: 'saml', provider: 'okta', metadataUrl: 'https://fake-saml.cue.test/metadata', defaultRole, mfaPolicy: 'ask' } });
  check(put.status === 200 && (put.body.sso as { connection?: { protocol?: string } } | undefined)?.connection?.protocol === 'saml', 'saml: connection saved from the metadata address', put.body);
  const test = await b.call('POST', `${base}/test`, { token: t.ownerToken });
  const run = await samlSignIn(b, `owner@x`, { email: (await (await import('../../../models/User')).default.findById(t.owner).lean<{ email: string }>())?.email }, { token: t.ownerToken, start: String(test.body.url) });
  check(run.callback?.status === 200 && run.callback.body.test === true, 'saml: the owner\'s test sign-in works', run.callback?.body ?? run.acs);
  const on = await b.call('POST', `${base}/enabled`, { token: t.ownerToken, body: { on: true } });
  check(on.status === 200, 'saml: turned on', on.body);
}
