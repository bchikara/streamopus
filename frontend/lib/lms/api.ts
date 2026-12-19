import { API_BASE_URL } from '@/lib/api-config';
import type { LmsChoice, LmsOptions, LmsPackage } from './view';

/**
 * Export for LMS calls (backend controllers/lmsController.ts). A source is an
 * edit's export or a webinar (its session id). Each answer carries the HTTP
 * status; status 0 means no answer (offline, server restarting).
 */

export type LmsSourceRef = { export: string } | { webinar: string };

interface Answer<T> { status: number; body: (Partial<T> & { success?: boolean; message?: string; code?: string }) | null }

async function call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json().catch(() => null)) as Answer<T>['body'] };
  } catch {
    return { status: 0, body: null };
  }
}

const query = (ref: LmsSourceRef): string => ('export' in ref ? `export=${encodeURIComponent(ref.export)}` : `webinar=${encodeURIComponent(ref.webinar)}`);
const offline = 'No connection to Cue. Check your internet and try again.';
const problem = (r: Answer<unknown>, fallback: string): string => (r.status === 0 ? offline : r.body?.message ?? fallback);

export async function lmsOptions(ref: LmsSourceRef): Promise<LmsOptions | { message: string }> {
  const r = await call<LmsOptions>('GET', `/api/lms/options?${query(ref)}`);
  if (r.status === 200 && r.body?.plan) return r.body as LmsOptions;
  return { message: problem(r, 'The LMS options did not load. Try again.') };
}

export async function lmsPackages(ref: LmsSourceRef): Promise<LmsPackage[] | null> {
  const r = await call<{ packages: LmsPackage[] }>('GET', `/api/lms/packages?${query(ref)}`);
  return r.status === 200 && Array.isArray(r.body?.packages) ? r.body.packages : null;
}

export async function makePackage(ref: LmsSourceRef, choice: LmsChoice): Promise<{ ok: true; pkg: LmsPackage } | { ok: false; message: string }> {
  const r = await call<{ package: LmsPackage }>('POST', '/api/lms/packages', { ...ref, ...choice });
  if (r.status === 202 && r.body?.package) return { ok: true, pkg: r.body.package };
  return { ok: false, message: problem(r, 'The package could not be started. Try again.') };
}

/** A fresh 10-minute link, asked for at the click; '' when it worked. */
export async function downloadPackage(id: string): Promise<string> {
  const r = await call<{ url: string; name: string }>('GET', `/api/lms/packages/${id}/download`);
  if (r.status !== 200 || !r.body?.url) return problem(r, 'The download could not be started. Try again.');
  const a = document.createElement('a');
  a.href = r.body.url;
  a.download = r.body.name ?? 'course.zip';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return '';
}

export async function stopLink(id: string): Promise<{ ok: true; pkg: LmsPackage | null } | { ok: false; message: string }> {
  const r = await call<{ package: LmsPackage | null }>('POST', `/api/lms/packages/${id}/revoke`);
  return r.status === 200 ? { ok: true, pkg: r.body?.package ?? null } : { ok: false, message: problem(r, 'The link could not be stopped. Try again.') };
}

export async function deletePackage(id: string): Promise<string> {
  const r = await call<unknown>('DELETE', `/api/lms/packages/${id}`);
  return r.status === 200 ? '' : problem(r, 'The package could not be deleted. Try again.');
}
