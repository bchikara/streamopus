/**
 * SAML 2.0 sign-in through the real routes, a real Mongo, a throwaway Redis
 * (the replay cache) and the in-process fake SAML IdP (services/sso/fake/):
 *   - setup: connection from the IdP's metadata address; SP metadata served;
 *     test sign-in; turned on; a certificate rotation keeps the test;
 *   - sign-in: a new person on the verified domain lands in the workspace
 *     with the default role; a response signed on the Response (not the
 *     Assertion) works too;
 *   - refused, each with no account made or signed in: unsigned, signed by
 *     another key, SHA-1, XML signature wrapping (the victim is never signed
 *     in), wrong audience, recipient, destination, issuer, InResponseTo,
 *     expired, not yet valid; the same response posted twice; a fresh
 *     sign-in carrying an assertion ID already used (Redis replay cache);
 *     another browser (no binding cookie);
 *   - an address on a domain the workspace did not verify is never linked;
 *   - Require SSO: password refused, the owner's break-glass password works.
 *
 *   run:   npx tsx src/services/sso/__checks__/saml-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import mongoose from 'mongoose';
import { check, finish, freePort, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Browser, PASSWORD, acsError, app, clearLimits, samlConnection, samlSignIn, signIn, state, team, tokenOf, type Team } from './ssoHarness';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.SSO_FAKE_IDP = 'true';
process.env.SSO_FAKE_DNS = 'true';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.USAGE_ENFORCE = 'false';

type Id = mongoose.Types.ObjectId;

async function setup(t: Team): Promise<void> {
  await samlConnection(t);
  const md = await new Browser().call('GET', `/api/auth/sso/saml/${t.ws}/metadata`);
  const xml = String(md.body.raw ?? '');
  check(md.status === 200 && xml.includes(`/api/auth/sso/saml/${t.ws}/acs`) && xml.includes('EntityDescriptor'), 'setup: SP metadata names the ACS', md.status);
  const { SsoConnection } = await import('../../../models/Sso');
  const conn = await SsoConnection.findOne({ workspaceId: t.ws }).lean<{ saml: { certs: string[]; entityId: string; ssoUrl: string } }>();
  const { makeTestCert } = await import('../fake/testCert');
  const next = makeTestCert('Rotation');
  const rot = await new Browser().call('PUT', `/api/workspaces/${t.ws}/sso`, { token: t.ownerToken, body: { protocol: 'saml', provider: 'okta', entityId: conn?.saml.entityId, ssoUrl: conn?.saml.ssoUrl, certs: [...(conn?.saml.certs ?? []), next.certPem], defaultRole: 'editor' } });
  const c = (rot.body.sso as { connection?: { enabled: boolean; testedAt: string | null; saml?: { certs: unknown[] } } } | undefined)?.connection;
  check(rot.status === 200 && c?.enabled === true && Boolean(c.testedAt) && c.saml?.certs.length === 2, 'setup: adding a certificate (rotation) keeps SSO on and tested', rot.body);
  const bad = await new Browser().call('PUT', `/api/workspaces/${t.ws}/sso`, { token: t.ownerToken, body: { protocol: 'saml', entityId: 'x', ssoUrl: 'http://idp.example.org/sso', certs: ['nope'] } });
  check(bad.status === 400, 'setup: an http sign-on URL and a bad certificate are refused', bad.body);
}

async function happy(t: Team): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const { SsoIdentity } = await import('../../../models/Sso');
  const b = new Browser();
  const r = await samlSignIn(b, 'newbie@acme.io', { name: 'New Bie' });
  check(r.acs.status === 303 && r.callback?.status === 200 && Boolean(tokenOf(r.callback)) && b.jar.has('refreshToken'), 'sign-in: a new person signs in through SAML', r.callback?.body ?? r.acs);
  const u = await User.findOne({ email: 'newbie@acme.io' }).lean<{ _id: Id; currentWorkspaceId?: Id }>();
  const ws = await Workspace.findById(t.ws).lean<{ members: Array<{ userId: Id; role: string }> }>();
  check(ws?.members.some((m) => String(m.userId) === String(u?._id) && m.role === 'editor') === true && String(u?.currentWorkspaceId) === String(t.ws), 'sign-in: lands in the workspace with the default role');
  check(Boolean(await SsoIdentity.exists({ userId: u?._id, issuer: new RegExp(`^saml:${String(t.ws)}:`) })), 'sign-in: the identity is kept per workspace');
  const again = await samlSignIn(new Browser(), 'newbie@acme.io', { tamper: 'sign-response' });
  check(again.callback?.status === 200 && (await User.countDocuments({ email: 'newbie@acme.io' })) === 1, 'sign-in: a signed Response (assertion unsigned) works, same account', again.callback?.body ?? again.acs);
}

const REFUSED = ['unsigned', 'bad-signature', 'sha1', 'wrong-audience', 'wrong-recipient', 'wrong-destination', 'wrong-issuer', 'wrong-in-response-to', 'expired', 'not-yet-valid'];

async function refusals(): Promise<void> {
  const User = (await import('../../../models/User')).default;
  for (const tamper of REFUSED) {
    const email = `t-${tamper}@acme.io`;
    const r = await samlSignIn(new Browser(), email, { tamper });
    check(r.acs.status === 303 && !r.callback && /^saml-/.test(acsError(r)) && !(await User.exists({ email })), `refused: ${tamper} (${acsError(r)})`, r.acs);
  }
  const unsigned = await samlSignIn(new Browser(), 'unsigned@acme.io', { tamper: 'unsigned' });
  check(acsError(unsigned) === 'saml-signature', 'refused: an unsigned assertion is a signature failure', acsError(unsigned));
  const audience = await samlSignIn(new Browser(), 'aud@acme.io', { tamper: 'wrong-audience' });
  check(acsError(audience) === 'saml-audience', 'refused: a wrong audience is an audience failure', acsError(audience));
  await User.create({ email: 'boss@acme.io', name: 'Boss', password: PASSWORD, provider: 'local', emailVerified: true });
  const wrap = await samlSignIn(new Browser(), 'newbie@acme.io', { tamper: 'wrap', evilEmail: 'boss@acme.io' });
  check(!wrap.callback && acsError(wrap) === 'saml-assertions', 'refused: XML signature wrapping', acsError(wrap));
  const { SsoIdentity } = await import('../../../models/Sso');
  const boss = await User.findOne({ email: 'boss@acme.io' }).lean<{ _id: Id }>();
  check(!(await SsoIdentity.exists({ userId: boss?._id })), 'refused: the wrapped victim is never linked or signed in');
}

async function replays(): Promise<void> {
  const b = new Browser();
  const first = await samlSignIn(b, 'newbie@acme.io');
  check(first.callback?.status === 200, 'replay: a sign-in to replay', first.callback?.body);
  const again = await b.postForm(first.acsPath, { SAMLResponse: first.response });
  check(again.status === 303 && !/code=/.test(again.location), 'replay: the same response posted again is refused', again.location);
  const fresh = await samlSignIn(new Browser(), 'newbie@acme.io', {}, { post: first.response });
  check(!fresh.callback && /^saml-/.test(acsError(fresh)), 'replay: an old response in a new sign-in is refused', acsError(fresh));
  const one = await samlSignIn(new Browser(), 'newbie@acme.io', { tamper: 'reuse-id' });
  check(one.callback?.status === 200, 'replay: a sign-in with a fixed assertion ID', one.callback?.body ?? one.acs);
  const two = await samlSignIn(new Browser(), 'newbie@acme.io', { tamper: 'reuse-id' });
  check(!two.callback && acsError(two) === 'saml-replay', 'replay: the same assertion ID again is refused (Redis replay cache)', acsError(two));
  const c = new Browser();
  const start = await c.call('POST', '/api/auth/sso/start', { body: { email: 'newbie@acme.io' } });
  const other = await samlSignIn(new Browser(), 'newbie@acme.io', {}, { start: String(start.body.url) });
  check(!other.callback && acsError(other) === 'state', 'replay: another browser (no binding cookie) is refused', acsError(other));
}

async function domains(t: Team): Promise<void> {
  const User = (await import('../../../models/User')).default;
  await User.create({ email: 'victim@elsewhere.io', name: 'Victim', password: PASSWORD, provider: 'local', emailVerified: true });
  const r = await samlSignIn(new Browser(), 'newbie@acme.io', { email: 'victim@elsewhere.io', nameId: 'attacker-1' });
  check(r.callback?.status === 403 && r.callback.body.code === 'account' && !tokenOf(r.callback), 'takeover: an address on an unverified domain is never linked', r.callback?.body ?? r.acs);
  const b = new Browser();
  const on = await b.call('PATCH', `/api/workspaces/${t.ws}/sso/domains/${t.domainId}`, { token: t.ownerToken, body: { requireSso: true } });
  check(on.status === 200, 'require: SSO required for the domain', on.body);
  const refused = await signIn(new Browser(), 'admin@acme.io');
  check(refused.status === 403 && refused.body.code === 'sso-required', 'require: a member\'s password is refused', refused.body);
  const glass = await signIn(new Browser(), 'owner@acme.io');
  check(glass.status === 200 && Boolean(tokenOf(glass)), 'require: the owner\'s break-glass password works', glass.body);
  const sso = await samlSignIn(new Browser(), 'admin@acme.io');
  check(sso.callback?.status === 200 && Boolean(tokenOf(sso.callback)), 'require: SAML still signs the member in', sso.callback?.body ?? sso.acs);
  const move = await new Browser().call('POST', '/api/auth/email-change', { token: tokenOf(sso.callback as Answer), body: { email: 'admin@personal.io', password: PASSWORD } });
  check(move.status === 409 && move.body.code === 'managed', 'require: a member cannot move their email off the required domain', move.body);
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  state.port = await freePort();
  process.env.PUBLIC_API_URL = `http://127.0.0.1:${state.port}`;
  process.env.MONGODB_URI = await openCheckDb('saml');
  const server = await app();
  try {
    const t = await team('Acme', 'acme.io');
    await setup(t);
    await happy(t);
    await refusals();
    await replays();
    await clearLimits();
    await domains(t);
  } catch (e) {
    check(false, 'crashed', (e as Error).stack);
  } finally {
    server.close();
    await closeCheckDb();
    redis.kill();
  }
  finish();
}

void main();
