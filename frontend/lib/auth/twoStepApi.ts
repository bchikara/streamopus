import { api } from '@/lib/api';
import type { Result, SudoReason } from '@/lib/developer/api';

/**
 * Two-step sign-in and recent sign-ins (backend controllers/twoStepController.ts).
 * Results carry `reauth` when the server wants the password first (sudo mode,
 * shared with Settings > Developer's ConfirmIdentity).
 */

export interface TwoStepStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryLeft: number;
  alwaysAsk: boolean;
  rememberedDevices: number;
  requiredBy: Array<{ id: string; name: string }>;
}

export interface SignInRow {
  id: string;
  at: string;
  device: string;
  place: string;
  method: 'password' | 'email-link' | 'google' | 'github';
  twoStep: boolean;
  current: boolean;
  active: boolean;
}

type Reply = { success?: boolean; message?: string; code?: string; status?: number; reauth?: unknown } & Record<string, unknown>;
const REASONS: readonly string[] = ['password-needed', 'password', 'recent-sign-in'];

function wrap<T>(r: Reply, pick: (r: Reply) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const reauth = r.status === 403 && typeof r.reauth === 'string' && REASONS.includes(r.reauth) ? (r.reauth as SudoReason) : undefined;
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code, ...(reauth ? { reauth } : {}) };
}

const status = (r: Reply): TwoStepStatus | undefined => (r.twoStep && typeof r.twoStep === 'object' ? (r.twoStep as TwoStepStatus) : undefined);
const withPassword = (body: Record<string, unknown>, password?: string) => (password ? { ...body, password } : body);

export async function getTwoStep(): Promise<Result<TwoStepStatus>> {
  return wrap((await api.get('/api/auth/two-step')) as unknown as Reply, status, 'Could not load two-step sign-in.');
}

export async function startSetup(password?: string): Promise<Result<{ secret: string; uri: string }>> {
  const r = (await api.post('/api/auth/two-step/setup', withPassword({}, password))) as unknown as Reply;
  return wrap(r, (x) => (typeof x.secret === 'string' && typeof x.uri === 'string' ? { secret: x.secret, uri: x.uri } : undefined), 'Could not start setup. Try again.');
}

export interface Enabled { recoveryCodes: string[]; accessToken?: string; twoStep: TwoStepStatus }

export async function enable(code: string): Promise<Result<Enabled>> {
  const r = (await api.post('/api/auth/two-step/enable', { code })) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.recoveryCodes) && status(x) ? { recoveryCodes: x.recoveryCodes as string[], accessToken: x.accessToken as string | undefined, twoStep: status(x) as TwoStepStatus } : undefined), 'That code did not work.');
}

export async function disable(code: string, password?: string): Promise<Result<TwoStepStatus>> {
  return wrap((await api.post('/api/auth/two-step/disable', withPassword({ code }, password))) as unknown as Reply, status, 'Could not turn it off.');
}

export async function newRecoveryCodes(code: string, password?: string): Promise<Result<{ recoveryCodes: string[]; twoStep: TwoStepStatus }>> {
  const r = (await api.post('/api/auth/two-step/recovery-codes', withPassword({ code }, password))) as unknown as Reply;
  return wrap(r, (x) => (Array.isArray(x.recoveryCodes) && status(x) ? { recoveryCodes: x.recoveryCodes as string[], twoStep: status(x) as TwoStepStatus } : undefined), 'Could not make new codes.');
}

/** Turning it off lowers protection: the server wants a code for that. */
export async function setAlwaysAsk(alwaysAsk: boolean, code?: string): Promise<Result<TwoStepStatus>> {
  return wrap((await api.patch('/api/auth/two-step', code ? { alwaysAsk, code } : { alwaysAsk })) as unknown as Reply, status, 'Could not save that.');
}

export async function forgetDevices(): Promise<Result<TwoStepStatus>> {
  return wrap((await api.delete('/api/auth/two-step/devices')) as unknown as Reply, status, 'Could not forget the devices.');
}

export async function getSignIns(): Promise<Result<SignInRow[]>> {
  return wrap((await api.get('/api/auth/sign-ins')) as unknown as Reply, (x) => (Array.isArray(x.signIns) ? (x.signIns as SignInRow[]) : undefined), 'Could not load recent sign-ins.');
}

export async function endSignIn(id: string): Promise<Result<true>> {
  return wrap((await api.delete(`/api/auth/sign-ins/${encodeURIComponent(id)}`)) as unknown as Reply, (x) => (x.success ? true : undefined), 'Could not sign that device out.');
}

export interface Verified { accessToken: string; redirect: string | null; recoveryLeft?: number }

/** Finishes a sign-in that waits for its code (the code page, app/signin/two-step). */
export async function verifyCode(code: string, rememberDevice: boolean): Promise<Result<Verified>> {
  const r = (await api.post('/api/auth/two-step/verify', { code, rememberDevice })) as unknown as Reply;
  return wrap(r, (x) => {
    const d = x.data as { accessToken?: string; redirect?: string | null; recoveryLeft?: number } | undefined;
    return d?.accessToken ? { accessToken: d.accessToken, redirect: d.redirect ?? null, recoveryLeft: d.recoveryLeft } : undefined;
  }, 'That code did not work.');
}

export async function pendingSignIn(): Promise<boolean> {
  const r = (await api.get('/api/auth/two-step/pending')) as unknown as Reply;
  return Boolean(r.success && r.waiting);
}

/** Where a sign-in that needs a code goes next (it keeps the page they were heading to). */
export const twoStepPath = (redirect?: string | null): string => `/signin/two-step${redirect && redirect !== '/dashboard' ? `?redirect=${encodeURIComponent(redirect)}` : ''}`;

/** "Recent sign-ins" method words. */
export const METHOD_LABEL: Record<SignInRow['method'], string> = { password: 'Password', 'email-link': 'Email link', google: 'Google', github: 'GitHub' };
