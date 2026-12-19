/**
 * SCIM 2.0 provisioning through the real routes (routes/scimRoutes.ts,
 * workspaceRoutes.ts), a real Mongo, a throwaway Redis, fake DNS and the fake
 * SAML IdP:
 *   - token: only the owner makes it, only after confirming the password,
 *     shown once (hash stored), rotation stops the old one, wrong tokens 401;
 *   - users: create (account made, member with the default role), filter
 *     `userName eq`, get, PUT, PATCH (Okta and Entra shapes), userName cannot
 *     change, DELETE 204 then 404;
 *   - deactivate (`active: "False"`) removes the person from the workspace,
 *     ends every session (refresh refused, access token refused), refuses
 *     password and SAML sign-in, and is audited; reactivate brings them back;
 *   - the owner cannot be deactivated;
 *   - groups: adding to Cue Admins makes them admin, removing puts them back;
 *   - scope: a token cannot read or change another workspace's people, nor
 *     create or reach anyone on a domain its workspace has not verified;
 *   - managed address: a provisioned member cannot change their email (asked
 *     now, or by a link asked for earlier); the owner and an unmanaged account
 *     can; a userName that is a list of addresses makes nothing.
 *
 *   run:   npx tsx src/services/scim/__checks__/scim-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server) and redis-server (a throwaway one).
 */
import mongoose from 'mongoose';
import { check, finish, freePort, request, throwawayRedis, type Answer } from '../../publicApi/__checks__/harness';
import { closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { Browser, PASSWORD, app, clearLimits, samlConnection, samlSignIn, settle, signIn, state, team, tokenOf, type Team } from '../../sso/__checks__/ssoHarness';

process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.SSO_FAKE_IDP = 'true';
process.env.SSO_FAKE_DNS = 'true';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.USAGE_ENFORCE = 'false';

type Id = mongoose.Types.ObjectId;

const scim = (token: string, method: string, path: string, body?: unknown): Promise<Answer> =>
  request(state.port, method, `/scim/v2${path}`, { headers: { Authorization: `Bearer ${token}`, Connection: 'close', ...(body !== undefined ? { 'Content-Length': String(Buffer.byteLength(JSON.stringify(body))) } : {}) }, body });

async function makeToken(t: Team): Promise<string> {
  const b = new Browser();
  const byAdmin = await b.call('POST', `/api/workspaces/${t.ws}/scim/token`, { token: t.adminToken, body: { password: PASSWORD } });
  check(byAdmin.status === 403, 'token: an admin cannot make it', byAdmin.body);
  const User = (await import('../../../models/User')).default;
  const { generateAccessToken } = await import('../../../utils/jwt');
  const owner = await User.findById(t.owner);
  const stale = owner ? generateAccessToken(owner, new Date(Date.now() - 60 * 60_000)) : '';
  const asked = await b.call('POST', `/api/workspaces/${t.ws}/scim/token`, { token: stale, body: {} });
  check(asked.status === 403 && asked.body.code === 'reauth', 'token: a stale sign-in is asked to confirm the password', asked.body);
  const made = await b.call('POST', `/api/workspaces/${t.ws}/scim/token`, { token: stale, body: { password: PASSWORD } });
  const secret = String((made.body.scim as { secret?: string } | undefined)?.secret ?? '');
  check(made.status === 200 && secret.startsWith('cue_scim_'), 'token: the owner makes it with the password', made.body);
  const view = await b.call('GET', `/api/workspaces/${t.ws}/scim`, { token: t.adminToken });
  check(view.status === 200 && !JSON.stringify(view.body).includes(secret) && Boolean((view.body.scim as { token?: unknown }).token), 'token: shown once (admins see only that it exists)', view.body);
  const { ScimToken } = await import('../../../models/Scim');
  check(!(await ScimToken.exists({ hash: secret })), 'token: stored hashed');
  check((await scim('cue_scim_' + 'x'.repeat(43), 'GET', '/Users')).status === 401, 'token: a wrong token is 401');
  return secret;
}

async function users(t: Team, token: string): Promise<string> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const made = await scim(token, 'POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'Sam@acme.io', name: { givenName: 'Sam', familyName: 'Lee' }, externalId: 'okta-1', active: true });
  const id = String(made.body.id ?? '');
  check(made.status === 201 && made.body.userName === 'sam@acme.io' && made.body.active === true, 'users: create', made.body);
  const sam = await User.findOne({ email: 'sam@acme.io' }).lean<{ _id: Id; name: string }>();
  const ws = await Workspace.findById(t.ws).lean<{ members: Array<{ userId: Id; role: string }> }>();
  check(sam?.name === 'Sam Lee' && ws?.members.some((m) => String(m.userId) === String(sam._id) && m.role === 'editor') === true, 'users: the account is made and joins with the default role');
  check((await scim(token, 'POST', '/Users', { userName: 'sam@acme.io' })).status === 409, 'users: the same userName again is 409');
  const found = await scim(token, 'GET', `/Users?filter=${encodeURIComponent('userName eq "sam@acme.io"')}`);
  check(found.status === 200 && found.body.totalResults === 1 && (found.body.Resources as Array<{ id: string }>)[0]?.id === id, 'users: filter userName eq', found.body);
  check((await scim(token, 'GET', `/Users?filter=${encodeURIComponent('userName eq "nobody@acme.io"')}`)).body.totalResults === 0, 'users: an unknown userName is an empty list');
  check((await scim(token, 'GET', `/Users/${id}`)).body.externalId === 'okta-1', 'users: get');
  const put = await scim(token, 'PUT', `/Users/${id}`, { userName: 'sam@acme.io', name: { givenName: 'Samuel', familyName: 'Lee' }, active: true });
  check(put.status === 200 && (put.body.name as { givenName: string }).givenName === 'Samuel', 'users: PUT replaces the name', put.body);
  const move = await scim(token, 'PATCH', `/Users/${id}`, { Operations: [{ op: 'replace', path: 'userName', value: 'sam@elsewhere.io' }] });
  check(move.status === 400 && move.body.scimType === 'mutability', 'users: userName (the email) cannot be changed', move.body);
  return id;
}

async function deactivation(t: Team, token: string, samId: string): Promise<void> {
  const User = (await import('../../../models/User')).default;
  const { Workspace } = await import('../../../models/Workspace');
  const RefreshToken = (await import('../../../models/RefreshToken')).default;
  const b = new Browser();
  const sso = await samlSignIn(b, 'sam@acme.io');
  const access = tokenOf(sso.callback as Answer);
  check(Boolean(access) && (await b.call('GET', '/api/auth/me', { token: access })).status === 200, 'deactivate: Sam signed in through SAML');
  const off = await scim(token, 'PATCH', `/Users/${samId}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  check(off.status === 200 && off.body.active === false, 'deactivate: Entra-style active "False"', off.body);
  const sam = await User.findOne({ email: 'sam@acme.io' }).lean<{ _id: Id }>();
  const ws = await Workspace.findById(t.ws).lean<{ members: Array<{ userId: Id }> }>();
  check(!ws?.members.some((m) => String(m.userId) === String(sam?._id)), 'deactivate: out of the workspace');
  check((await RefreshToken.countDocuments({ userId: sam?._id })) === 0 && (await b.call('POST', '/api/auth/refresh')).status === 401, 'deactivate: sessions revoked (refresh refused)');
  check((await b.call('GET', '/api/auth/me', { token: access })).status === 401, 'deactivate: the access token stops at once');
  const again = await samlSignIn(new Browser(), 'sam@acme.io');
  check(again.callback?.status === 403 && again.callback.body.code === 'deactivated', 'deactivate: SAML sign-in refused', again.callback?.body ?? again.acs);
  await User.create({ email: 'pat@acme.io', name: 'Pat', password: PASSWORD, provider: 'local', emailVerified: true });
  const pat = await scim(token, 'POST', '/Users', { userName: 'pat@acme.io', active: false });
  check(pat.status === 201 && pat.body.active === false, 'deactivate: an existing account provisioned inactive', pat.body);
  const pw = await signIn(new Browser(), 'pat@acme.io');
  check(pw.status === 403 && pw.body.code === 'deactivated', 'deactivate: password sign-in refused', pw.body);
  await settle();
  const { Activity } = await import('../../../models/Activity');
  check(Boolean(await Activity.exists({ workspaceId: t.ws, action: 'scim.user_deactivated' })), 'deactivate: audited');
  const on = await scim(token, 'PATCH', `/Users/${samId}`, { Operations: [{ op: 'replace', value: { active: true } }] });
  const back = await Workspace.findById(t.ws).lean<{ members: Array<{ userId: Id; role: string }> }>();
  check(on.status === 200 && back?.members.some((m) => String(m.userId) === String(sam?._id) && m.role === 'editor') === true, 'reactivate: back with the same role', on.body);
  const owner = await scim(token, 'POST', '/Users', { userName: 'owner@acme.io' });
  const ownerOff = await scim(token, 'PATCH', `/Users/${String(owner.body.id)}`, { Operations: [{ op: 'replace', path: 'active', value: false }] });
  check(ownerOff.status === 403, 'owner: cannot be deactivated through SCIM', ownerOff.body);
}

async function groups(t: Team, token: string, samId: string): Promise<void> {
  const { Workspace } = await import('../../../models/Workspace');
  const list = await scim(token, 'GET', `/Groups?filter=${encodeURIComponent('displayName eq "Cue Admins"')}`);
  check(list.status === 200 && list.body.totalResults === 1, 'groups: find Cue Admins by name', list.body);
  const add = await scim(token, 'PATCH', '/Groups/admins', { Operations: [{ op: 'add', path: 'members', value: [{ value: samId }] }] });
  const roleOf = async () => (await Workspace.findById(t.ws).lean<{ members: Array<{ userId: Id; role: string }> }>())?.members;
  const User = (await import('../../../models/User')).default;
  const sam = await User.findOne({ email: 'sam@acme.io' }).lean<{ _id: Id }>();
  check(add.status === 200 && (await roleOf())?.find((m) => String(m.userId) === String(sam?._id))?.role === 'admin', 'groups: added to Cue Admins = admin', add.body);
  const rm = await scim(token, 'PATCH', '/Groups/admins', { Operations: [{ op: 'remove', path: `members[value eq "${samId}"]` }] });
  check(rm.status === 200 && (await roleOf())?.find((m) => String(m.userId) === String(sam?._id))?.role === 'editor', 'groups: removed = back to the default role', rm.body);
  check((await scim(token, 'POST', '/Groups', { displayName: 'New' })).status === 403, 'groups: cannot be made');
}

async function scope(t: Team, token: string, samId: string): Promise<void> {
  await clearLimits();
  const beta = await team('Beta', 'beta.io');
  const b = new Browser();
  const other = String(((await b.call('POST', `/api/workspaces/${beta.ws}/scim/token`, { token: beta.ownerToken, body: { password: PASSWORD } })).body.scim as { secret?: string }).secret);
  const betaUser = await scim(other, 'POST', '/Users', { userName: 'bo@beta.io' });
  check(betaUser.status === 201, 'scope: the other workspace provisions its own person', betaUser.body);
  const betaId = String(betaUser.body.id);
  check((await scim(token, 'GET', `/Users/${betaId}`)).status === 404, 'scope: a token cannot read another workspace\'s person');
  check((await scim(token, 'PATCH', `/Users/${betaId}`, { Operations: [{ op: 'replace', path: 'active', value: false }] })).status === 404, 'scope: nor deactivate them');
  check((await scim(token, 'DELETE', `/Users/${betaId}`)).status === 404, 'scope: nor delete them');
  check((await scim(other, 'GET', `/Users/${samId}`)).status === 404, 'scope: and the other way round');
  check((await scim(token, 'POST', '/Users', { userName: 'bo2@beta.io' })).status === 400, 'scope: cannot create on another workspace\'s domain');
  check((await scim(token, 'POST', '/Users', { userName: 'x@unverified.io' })).status === 400, 'scope: cannot create on an unverified domain');
  const added = await b.call('POST', `/api/workspaces/${t.ws}/sso/domains`, { token: t.ownerToken, body: { domain: 'acme2.io' } });
  check(added.status === 200, 'scope: a second domain added, not verified');
  check((await scim(token, 'POST', '/Users', { userName: 'y@acme2.io' })).status === 400, 'scope: cannot create on a domain added but not verified');
  const listed = await scim(token, 'GET', '/Users');
  check(!JSON.stringify(listed.body).includes('beta.io'), 'scope: the list shows only this workspace\'s domains');
}

/**
 * Security review 2026-12-17: a provisioned member cannot move their email out of the IdP's
 * domain (request or an earlier link); the owner and an unmanaged account still can; an
 * asserted userName that is a list of addresses makes nothing.
 */
async function managedAddress(t: Team, token: string): Promise<void> {
  await clearLimits();
  const User = (await import('../../../models/User')).default;
  const { hashOneTimeToken } = await import('../../../utils/oneTimeToken');
  await User.create({ email: 'kim@acme.io', name: 'Kim', password: PASSWORD, provider: 'local', emailVerified: true });
  check((await scim(token, 'POST', '/Users', { userName: 'kim@acme.io' })).status === 201, 'managed: Kim provisioned');
  const kim = new Browser();
  const kimToken = tokenOf(await signIn(kim, 'kim@acme.io'));
  const asked = await kim.call('POST', '/api/auth/email-change', { token: kimToken, body: { email: 'kim@personal.io', password: PASSWORD } });
  check(asked.status === 409 && asked.body.code === 'managed' && /identity provider/.test(String(asked.body.message)), 'managed: a provisioned member cannot ask to change their email', asked.body);
  await User.updateOne({ email: 'kim@acme.io' }, { $set: { pendingEmail: 'kim@personal.io', emailChangeToken: hashOneTimeToken('link-asked-earlier-1234'), emailChangeExpires: new Date(Date.now() + 3_600_000) } });
  const confirm = await new Browser().call('POST', '/api/auth/email-change/confirm', { body: { token: 'link-asked-earlier-1234' } });
  const after = await User.findOne({ _id: (await User.findOne({ email: 'kim@acme.io' }))?._id }).select('+pendingEmail').lean<{ email: string; pendingEmail?: string }>();
  check(confirm.status === 409 && confirm.body.code === 'managed' && after?.email === 'kim@acme.io' && !after.pendingEmail, 'managed: a link asked for earlier cannot change it either', confirm.body);
  const owner = await new Browser().call('POST', '/api/auth/email-change', { token: t.ownerToken, body: { email: 'owner@personal.io', password: PASSWORD } });
  check(owner.status === 200, 'managed: the owner can still change theirs (break-glass)', owner.body);
  await User.create({ email: 'free@nobody.io', name: 'Free', password: PASSWORD, provider: 'local', emailVerified: true });
  const free = new Browser();
  const freeAsk = await free.call('POST', '/api/auth/email-change', { token: tokenOf(await signIn(free, 'free@nobody.io')), body: { email: 'free@other.io', password: PASSWORD } });
  check(freeAsk.status === 200, 'managed: an account on a domain nobody holds can change', freeAsk.body);
  const list = await scim(token, 'POST', '/Users', { userName: 'ceo@victim.example,x@acme.io' });
  check(list.status === 400 && !(await User.exists({ email: /victim\.example/ })), 'mailbox: a userName that is a list makes nothing', list.body);
}

async function lifecycle(t: Team, token: string, samId: string): Promise<void> {
  const del = await scim(token, 'DELETE', `/Users/${samId}`);
  check(del.status === 204, 'delete: 204', del.body);
  check((await scim(token, 'GET', `/Users/${samId}`)).status === 404, 'delete: then 404');
  const rot = await new Browser().call('POST', `/api/workspaces/${t.ws}/scim/token`, { token: t.ownerToken, body: { password: PASSWORD } });
  const next = String((rot.body.scim as { secret?: string }).secret);
  check((await scim(token, 'GET', '/Users')).status === 401 && (await scim(next, 'GET', '/Users')).status === 200, 'rotate: the old token stops, the new one works');
  const rev = await new Browser().call('DELETE', `/api/workspaces/${t.ws}/scim/token`, { token: t.ownerToken, body: { password: PASSWORD } });
  check(rev.status === 200 && (await scim(next, 'GET', '/Users')).status === 401, 'revoke: the token stops');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  state.port = await freePort();
  process.env.PUBLIC_API_URL = `http://127.0.0.1:${state.port}`;
  process.env.MONGODB_URI = await openCheckDb('scim');
  const server = await app();
  try {
    const t = await team('Acme', 'acme.io');
    await samlConnection(t);
    const token = await makeToken(t);
    const samId = await users(t, token);
    await deactivation(t, token, samId);
    await groups(t, token, samId);
    await scope(t, token, samId);
    await managedAddress(t, token);
    await lifecycle(t, token, samId);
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
