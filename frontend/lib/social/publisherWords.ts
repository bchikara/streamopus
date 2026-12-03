/**
 * The Publisher worker's words for the screen, pure (lib/social/__checks__/publisher.check.mjs):
 * its status line, an account's mode, quiet hours and log kinds.
 */

import { availabilityOf, comingSoonLine } from '../availability';

export type PublisherMode = 'off' | 'drafts' | 'auto';

export interface WorkerState { enabled: boolean; paused: boolean; pending: number; autoAccounts: number; draftAccounts: number }

/** One line for the worker card: what it is doing now. */
export function workerStatus(s: WorkerState): { label: string; line: string; tone: 'off' | 'on' | 'paused' } {
  if (!s.enabled) return { label: 'Off', line: 'Turn it on to get posts drafted from your best clips. Nothing is posted without your approval unless you turn on autopilot for an account.', tone: 'off' };
  if (s.paused) return { label: 'Paused', line: 'Nothing is drafted and no Publisher post goes out until you resume.', tone: 'paused' };
  const who = s.autoAccounts ? `Autopilot on ${s.autoAccounts} account${s.autoAccounts === 1 ? '' : 's'}` : 'Drafts for your approval';
  const waiting = s.pending ? `${s.pending} waiting for you` : 'Nothing waiting for you';
  if (!s.autoAccounts && !s.draftAccounts) return { label: 'On', line: 'Every account is set to Off. Pick Drafts or Autopilot for one in Settings.', tone: 'on' };
  return { label: s.autoAccounts ? 'Autopilot' : 'Drafting', line: `${who}. ${waiting}.`, tone: 'on' };
}

export const MODE_LABEL: Record<PublisherMode, string> = { off: 'Off', drafts: 'Drafts', auto: 'Autopilot' };

export const hhmm = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const toMinute = (t: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v < 1440 ? v : null;
};

export function quietLine(q: { on: boolean; startMinute: number; endMinute: number }): string {
  return q.on ? `Quiet hours ${hhmm(q.startMinute)} to ${hhmm(q.endMinute)}` : 'No quiet hours';
}

/** "3 min ago", "2 h ago", "Mon 1 Dec" for the last run line. */
export function agoLabel(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)} min ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3600_000)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** The title shown for a draft from its platform fields. */
export function draftTitle(platform: string, fields: Record<string, unknown>, fallback: string): string {
  const v = platform === 'youtube' ? fields.title : fields.caption;
  return typeof v === 'string' && v.trim() ? v : fallback;
}

/**
 * The Publisher settings line when no account is connected, by the platforms'
 * availability (lib/availability.ts; Buffer's channel picker: networks that
 * are not live read "Coming soon" with nothing to press). Some ready: name
 * them and where to connect. None ready: publishing is coming soon, so the
 * line never sends anyone to a Settings page that cannot connect anything.
 */
export function noAccountsLine(platforms: Array<{ name: string; state: string }> | undefined): { kind: 'connect' | 'soon'; text: string } {
  const ready = (platforms ?? []).filter((p) => availabilityOf(p.state, false) === 'connect').map((p) => p.name);
  if (!ready.length) return { kind: 'soon', text: comingSoonLine('Publishing to your accounts', 'Clips are still found and scored, ready for when it arrives.') };
  const names = ready.length === 1 ? ready[0] : `${ready.slice(0, -1).join(', ')} or ${ready[ready.length - 1]}`;
  return { kind: 'connect', text: `Connect ${names} in Settings > Publishing accounts first.` };
}
