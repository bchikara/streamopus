import { readCookieDomain } from '../utils/cookieDomain';

/** Readers for config/env.ts: each reads one variable from process.env at call time and fails fast on a bad value. */

export type NodeEnv = 'development' | 'production' | 'test';
export type EmailMode = 'send' | 'outbox';
export type ProcessRole = 'all' | 'api' | 'worker';

export function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Missing required env var: ${key}`);
  }
  return value;
}

export function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export function num(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) throw new Error(`Env var ${key} must be a number, got "${raw}"`);
  return parsed;
}

export function bool(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  return raw === 'true' || raw === '1';
}

export function processRole(): ProcessRole {
  const raw = process.env.PROCESS_ROLE;
  if (raw === undefined || raw === '') return 'all';
  if (raw === 'all' || raw === 'api' || raw === 'worker') return raw;
  throw new Error(`Env var PROCESS_ROLE must be "all", "api" or "worker", got "${raw}"`);
}

export function nodeEnv(): NodeEnv {
  const v = process.env.NODE_ENV;
  if (v === 'production' || v === 'test') return v;
  return 'development';
}

/** Unset keeps production as it was (send); NODE_ENV=test never sends. */
export function emailMode(node: NodeEnv): EmailMode {
  const raw = process.env.EMAIL_MODE;
  if (raw === undefined || raw === '') return node === 'test' ? 'outbox' : 'send';
  if (raw === 'send' || raw === 'outbox') return raw;
  throw new Error(`Env var EMAIL_MODE must be "send" or "outbox", got "${raw}"`);
}

/**
 * COOKIE_DOMAIN checked against FRONTEND_URL and PUBLIC_API_URL (utils/cookieDomain.ts):
 * a value that browsers would refuse stops the start, so sign-ins never vanish silently.
 */
export function cookieDomain(raw: string, production: boolean): string {
  const v = readCookieDomain(raw, process.env.FRONTEND_URL ?? 'http://localhost:3000', process.env.PUBLIC_API_URL ?? '', production);
  if (!v.ok) throw new Error(v.problem);
  return v.domain;
}
