import { scrubText, scrubUrl } from '@/lib/monitoring/scrub';
import { errorEntry, remember, type RecentError } from './errorBuffer';

/**
 * The last few browser errors on this tab, kept in memory only, so support
 * chat can offer them as diagnostics (the person sees each line before
 * sending, components/support/DiagnosticsCard). Each is scrubbed as it is
 * caught (emails, tokens, IPs; the page path loses its query string) and
 * capped at 200 characters. Nothing is stored or sent on its own.
 * Installed once from instrumentation-client.ts.
 */

export type { RecentError };

let buffer: RecentError[] = [];
let installed = false;

export const recentErrors = (): RecentError[] => [...buffer];

export function installRecentErrors(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const clean = { text: scrubText, url: scrubUrl };
  const add = (raw: unknown) => { buffer = remember(buffer, errorEntry(raw, window.location.pathname, new Date(), clean)); };
  window.addEventListener('error', (e) => add(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => add(e.reason));
}
