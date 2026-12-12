import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../../config/env';
import { pkceChallenge } from '../../../utils/ssoRules';
import { setLocalIdp, type IdpAnswer, type IdpRequest } from '../idpHttp';
import { allowAuthorizeUrl } from '../oidc';
import { setFakeCname, setFakeTxt } from '../dns';

/**
 * TEST ONLY: a tiny OpenID provider inside the API (SSO_FAKE_IDP, never in
 * production; config/envGroups/sso.ts forces it off there and server.ts
 * mounts it only outside production). The browser sees its authorize page at
 * /api/dev/fake-oidc/authorize; discovery, keys and the token exchange are
 * answered in process through services/sso/idpHttp.ts setLocalIdp, so the
 * relying party code runs exactly as against a real provider.
 *
 * It checks what a real provider checks: the client id and secret, the
 * redirect address of the code, the PKCE verifier, single-use 2-minute codes.
 * POST /api/dev/fake-oidc/next {email, name?, sub?, mfa?, emailVerified?, hd?, tamper?}
 * picks who signs in next (else the login hint); `tamper` makes a broken
 * token (wrong-nonce, wrong-aud, wrong-iss, expired, bad-signature, alg-none)
 * so the checks can prove each is refused.
 */

export const FAKE_ISSUER = 'https://fake-idp.cue.test';
export const FAKE_CLIENT_ID = 'cue-fake-client';
export const FAKE_CLIENT_SECRET = 'cue-fake-secret';

type Tamper = 'wrong-nonce' | 'wrong-aud' | 'wrong-iss' | 'expired' | 'bad-signature' | 'alg-none';
interface NextUser { email?: string; name?: string; sub?: string; mfa?: boolean; emailVerified?: boolean; hd?: string; tamper?: Tamper }
interface Pending { clientId: string; redirectUri: string; nonce: string; challenge: string; user: NextUser; expiresAt: number }

let keyPairs: { main: crypto.KeyPairKeyObjectResult; other: crypto.KeyPairKeyObjectResult } | null = null;
/** Made on first use, so nothing is generated unless the fake runs. */
const keys = () => (keyPairs ??= { main: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), other: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }) });
const KID = 'fake-1';
const codes = new Map<string, Pending>();
let next: NextUser = {};

const apiBase = (): string => env.PUBLIC_API_URL || 'https://localhost:8000';
const authorizeEndpoint = (): string => `${apiBase()}/api/dev/fake-oidc/authorize`;

function discovery(): unknown {
  return {
    issuer: FAKE_ISSUER, authorization_endpoint: authorizeEndpoint(), token_endpoint: `${FAKE_ISSUER}/token`, jwks_uri: `${FAKE_ISSUER}/jwks`,
    response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_basic'],
  };
}

function idToken(p: Pending): string {
  const u = p.user;
  const email = (u.email ?? 'someone@example.org').toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: u.sub ?? `fake-${crypto.createHash('sha256').update(email).digest('hex').slice(0, 16)}`, email,
    email_verified: u.emailVerified ?? true, name: u.name ?? email.split('@')[0],
    nonce: u.tamper === 'wrong-nonce' ? 'not-the-nonce' : p.nonce, amr: u.mfa ? ['pwd', 'mfa'] : ['pwd'], ...(u.hd ? { hd: u.hd } : {}),
    iat: u.tamper === 'expired' ? now - 3600 : now, exp: u.tamper === 'expired' ? now - 1800 : now + 300,
  };
  if (u.tamper === 'alg-none') return `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ ...claims, iss: FAKE_ISSUER, aud: p.clientId })).toString('base64url')}.`;
  const key = u.tamper === 'bad-signature' ? keys().other.privateKey : keys().main.privateKey;
  return jwt.sign(claims, key, { algorithm: 'RS256', keyid: KID, issuer: u.tamper === 'wrong-iss' ? 'https://evil.test' : FAKE_ISSUER, audience: u.tamper === 'wrong-aud' ? 'someone-else' : p.clientId });
}

function basicAuth(h: string | undefined): [string, string] | null {
  const m = /^Basic (.+)$/.exec(h ?? '');
  if (!m) return null;
  const [id, secret] = Buffer.from(m[1], 'base64').toString('utf8').split(':');
  return [decodeURIComponent(id ?? ''), decodeURIComponent(secret ?? '')];
}

function token(r: IdpRequest): IdpAnswer {
  const form = new URLSearchParams(r.body ?? '');
  const creds = basicAuth(r.headers?.Authorization);
  const code = form.get('code') ?? '';
  const p = codes.get(code);
  codes.delete(code);
  if (!creds || creds[0] !== FAKE_CLIENT_ID || creds[1] !== FAKE_CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client' } };
  if (!p || p.expiresAt < Date.now() || p.clientId !== creds[0] || p.redirectUri !== form.get('redirect_uri')) return { status: 400, json: { error: 'invalid_grant' } };
  if (pkceChallenge(form.get('code_verifier') ?? '') !== p.challenge) return { status: 400, json: { error: 'invalid_grant', error_description: 'PKCE' } };
  return { status: 200, json: { access_token: crypto.randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300, id_token: idToken(p) } };
}

async function local(r: IdpRequest): Promise<IdpAnswer> {
  const path = r.url.slice(FAKE_ISSUER.length);
  if (r.method === 'GET' && path === '/.well-known/openid-configuration') return { status: 200, json: discovery() };
  if (r.method === 'GET' && path === '/jwks') return { status: 200, json: { keys: [{ ...keys().main.publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] } };
  if (r.method === 'POST' && path === '/token') return token(r);
  return { status: 404, json: { error: 'not_found' } };
}

function authorize(req: Request, res: Response): void {
  const q = req.query as Record<string, unknown>;
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '');
  const redirectUri = s('redirect_uri');
  const front = env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
  if (s('client_id') !== FAKE_CLIENT_ID || !redirectUri.startsWith(`${front}/`)) { res.status(400).send('Unknown client or redirect address.'); return; }
  if (s('response_type') !== 'code' || s('code_challenge_method') !== 'S256' || !s('code_challenge') || !s('nonce') || !s('state')) { res.status(400).send('Missing PKCE, nonce or state.'); return; }
  const user: NextUser = { ...next, email: next.email ?? (s('login_hint') || undefined) };
  next = {};
  const code = crypto.randomBytes(24).toString('base64url');
  codes.set(code, { clientId: FAKE_CLIENT_ID, redirectUri, nonce: s('nonce'), challenge: s('code_challenge'), user, expiresAt: Date.now() + 120_000 });
  const back = new URL(redirectUri);
  back.searchParams.set('code', code);
  back.searchParams.set('state', s('state'));
  res.redirect(302, back.toString());
}

/** The dev router; registers the in-process provider. Returns null unless SSO_FAKE_IDP is on (never in production). */
export function fakeOidcRouter(): Router | null {
  if (!env.SSO_FAKE_IDP || env.NODE_ENV === 'production') return null;
  setLocalIdp(FAKE_ISSUER, local);
  allowAuthorizeUrl((url) => url === authorizeEndpoint());
  const router = Router();
  router.get('/authorize', authorize);
  router.post('/next', (req, res) => { next = (req.body ?? {}) as NextUser; res.json({ success: true }); });
  return router;
}

/** The dev router for fake DNS records. Null unless SSO_FAKE_DNS is on (never in production). */
export function fakeDnsRouter(): Router | null {
  if (!env.SSO_FAKE_DNS || env.NODE_ENV === 'production') return null;
  const router = Router();
  router.post('/', (req, res) => {
    const b = (req.body ?? {}) as { name?: unknown; value?: unknown; type?: unknown };
    if (typeof b.name !== 'string') { res.status(400).json({ success: false }); return; }
    const value = typeof b.value === 'string' ? b.value : null;
    if (b.type === 'CNAME') setFakeCname(b.name, value); else setFakeTxt(b.name, value);
    res.json({ success: true });
  });
  return router;
}

/** The issuer a connection may use only while the fake runs. */
export const fakeIssuerAllowed = (): string | null => (env.SSO_FAKE_IDP && env.NODE_ENV !== 'production' ? FAKE_ISSUER : null);
