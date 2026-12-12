import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ALLOWED_ALGS, CLOCK_SKEW_S, checkClaims, type Claims } from '../../utils/ssoRules';
import { IdpError, idpCall } from './idpHttp';

/**
 * A small OpenID Connect relying party (authorization code flow with PKCE
 * S256, nonce and state), written on jsonwebtoken and Node's crypto because no
 * OIDC library is installed (openid-client would be the one to add; noted in
 * docs/SSO.md). What it does:
 * - discovery: the provider's own document, whose `issuer` must equal the
 *   configured issuer exactly (mix-up defence), with https endpoints;
 * - keys: the provider's JWKS, cached an hour, read again at most once a
 *   minute when a token names a key id we do not have (key rotation);
 * - the token exchange: client_secret_basic, or client_secret_post when that
 *   is all the provider lists;
 * - the ID token: an allowed asymmetric algorithm (never "none" or HS*), the
 *   signature against the provider's key, then utils/ssoRules.ts checkClaims.
 */

export interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; token_endpoint_auth_methods_supported?: string[] }

const HOUR = 3_600_000;
const discoveries = new Map<string, { at: number; doc: Discovery }>();
const keySets = new Map<string, { at: number; keys: crypto.JsonWebKey[] }>();

const isHttps = (v: unknown): v is string => typeof v === 'string' && /^https:\/\//.test(v);

/** Lets the in-process fake (and only it) use its own http authorize page on a dev API. */
let extraAuthorizeOk: (url: string) => boolean = () => false;
export function allowAuthorizeUrl(test: (url: string) => boolean): void { extraAuthorizeOk = test; }

export async function discover(issuer: string, fresh = false): Promise<Discovery> {
  const hit = discoveries.get(issuer);
  if (hit && !fresh && Date.now() - hit.at < HOUR) return hit.doc;
  const ans = await idpCall({ method: 'GET', url: `${issuer}/.well-known/openid-configuration` });
  const d = ans.json as Partial<Discovery> | null;
  if (ans.status !== 200 || !d) throw new IdpError('The provider\'s OpenID configuration could not be read. Check the issuer.', 'bad-answer');
  if (d.issuer !== issuer) throw new IdpError('The provider names a different issuer than the one entered.', 'bad-answer');
  const authOk = isHttps(d.authorization_endpoint) || (typeof d.authorization_endpoint === 'string' && extraAuthorizeOk(d.authorization_endpoint));
  if (!authOk || !isHttps(d.token_endpoint) || !isHttps(d.jwks_uri)) throw new IdpError('The provider\'s endpoints must be https addresses.', 'bad-answer');
  const doc: Discovery = {
    issuer: d.issuer, authorization_endpoint: d.authorization_endpoint as string, token_endpoint: d.token_endpoint, jwks_uri: d.jwks_uri,
    ...(Array.isArray(d.token_endpoint_auth_methods_supported) ? { token_endpoint_auth_methods_supported: d.token_endpoint_auth_methods_supported } : {}),
  };
  discoveries.set(issuer, { at: Date.now(), doc });
  return doc;
}

async function keysOf(jwksUri: string, fresh: boolean): Promise<crypto.JsonWebKey[]> {
  const hit = keySets.get(jwksUri);
  if (hit && (!fresh ? Date.now() - hit.at < HOUR : Date.now() - hit.at < 60_000)) return hit.keys;
  const ans = await idpCall({ method: 'GET', url: jwksUri });
  const keys = (ans.json as { keys?: unknown } | null)?.keys;
  if (ans.status !== 200 || !Array.isArray(keys)) throw new IdpError('The provider\'s signing keys could not be read.', 'bad-answer');
  const list = keys.filter((k): k is crypto.JsonWebKey => Boolean(k) && typeof k === 'object');
  keySets.set(jwksUri, { at: Date.now(), keys: list });
  return list;
}

export function authorizeUrl(d: Discovery, p: { clientId: string; redirectUri: string; state: string; nonce: string; challenge: string; loginHint?: string }): string {
  const q = new URLSearchParams({
    response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, scope: 'openid email profile',
    state: p.state, nonce: p.nonce, code_challenge: p.challenge, code_challenge_method: 'S256',
    ...(p.loginHint ? { login_hint: p.loginHint } : {}),
  });
  return `${d.authorization_endpoint}${d.authorization_endpoint.includes('?') ? '&' : '?'}${q.toString()}`;
}

/** Swaps the code (with the PKCE verifier) for tokens; returns the raw ID token. */
export async function exchangeCode(d: Discovery, p: { clientId: string; clientSecret: string; code: string; redirectUri: string; verifier: string }): Promise<string> {
  const methods = d.token_endpoint_auth_methods_supported;
  const usePost = Boolean(methods && !methods.includes('client_secret_basic') && methods.includes('client_secret_post'));
  const form = new URLSearchParams({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri, code_verifier: p.verifier, ...(usePost ? { client_id: p.clientId, client_secret: p.clientSecret } : {}) });
  const basic = Buffer.from(`${encodeURIComponent(p.clientId)}:${encodeURIComponent(p.clientSecret)}`).toString('base64');
  const ans = await idpCall({
    method: 'POST', url: d.token_endpoint, body: form.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(usePost ? {} : { Authorization: `Basic ${basic}` }) },
  });
  const idToken = (ans.json as { id_token?: unknown } | null)?.id_token;
  if (ans.status !== 200 || typeof idToken !== 'string') throw new IdpError('The provider did not accept the sign-in. Try again.', 'bad-answer');
  return idToken;
}

function headerOf(token: string): { alg?: string; kid?: string } {
  const decoded = jwt.decode(token, { complete: true });
  return decoded && typeof decoded === 'object' ? (decoded.header as { alg?: string; kid?: string }) : {};
}

async function keyFor(d: Discovery, alg: string, kid: string | undefined): Promise<crypto.KeyObject> {
  const kty = alg.startsWith('ES') ? 'EC' : 'RSA';
  const pick = (keys: crypto.JsonWebKey[]) => keys.find((k) => k.kty === kty && (!kid || (k as { kid?: string }).kid === kid) && (!(k as { use?: string }).use || (k as { use?: string }).use === 'sig'));
  const jwk = pick(await keysOf(d.jwks_uri, false)) ?? pick(await keysOf(d.jwks_uri, true));
  if (!jwk) throw new IdpError('The sign-in was signed with a key the provider does not publish.', 'bad-answer');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

export type VerifiedToken = { ok: true; claims: Claims; sub: string; email: string; name: string } | { ok: false; reason: string };

/** The ID token's signature and claims; a failure names its reason for the log, never shown as is. */
export async function verifyIdToken(d: Discovery, token: string, want: { issuer: string; clientId: string; nonce: string }): Promise<VerifiedToken> {
  const { alg, kid } = headerOf(token);
  if (!alg || !(ALLOWED_ALGS as readonly string[]).includes(alg)) return { ok: false, reason: 'algorithm' };
  let claims: Claims;
  try {
    const key = await keyFor(d, alg, kid);
    claims = jwt.verify(token, key, { algorithms: [alg as jwt.Algorithm], issuer: want.issuer, audience: want.clientId, clockTolerance: CLOCK_SKEW_S }) as Claims;
  } catch (e) {
    return { ok: false, reason: e instanceof IdpError ? e.message : `signature: ${(e as Error).name}` };
  }
  const v = checkClaims(claims, want, Math.floor(Date.now() / 1000));
  return v.ok ? { ok: true, claims, sub: v.sub, email: v.email, name: v.name } : v;
}

/** Checks only: forget cached discovery documents and keys. */
export function clearOidcCaches(): void { discoveries.clear(); keySets.clear(); }
