/**
 * The Distribution tab's data (backend services/podcast/distributionView.ts)
 * and the words the tab shows for it. Pure, no imports: checked by
 * __checks__/distribution-state.check.mjs.
 */

export type CheckState = 'pass' | 'warn' | 'fail';
export interface FeedCheckLine { id: string; label: string; state: CheckState; detail: string; fix?: string }

export type DirectoryStatus = 'not-submitted' | 'submitted' | 'live';
export interface DirectoryView {
  id: string; name: string; submitUrl?: string; via: 'direct' | 'apple' | 'podcastindex'; verify: 'email-code' | 'account' | 'none';
  steps: string[]; wait: string; api?: 'podcastindex';
  ready: boolean; blocking: Array<{ id: string; label: string; fix?: string }>;
  status: DirectoryStatus; url?: string; submittedAt?: string; liveAt?: string;
}

export type EmailMode = 'always' | 'temporary' | 'hidden';
export interface EmailState { mode: EmailMode; hasEmail: boolean; visible: boolean; until?: string; daysLeft?: number; address?: string }

export interface Funding { url: string; text: string }
export interface Txt { purpose?: string; value: string }

export interface Distribution {
  feedUrl: string; checks: FeedCheckLine[]; directories: DirectoryView[]; email: EmailState;
  funding: Funding[]; txt: Txt[]; podcastIndex: { available: boolean }; checkedAt: string;
}

export type Tone = 'done' | 'ready' | 'blocked' | 'waiting';

/** The chip on a directory row: where it stands, or what it waits for. */
export function directoryChip(d: DirectoryView): { label: string; tone: Tone } {
  if (d.status === 'live') return { label: 'Live', tone: 'done' };
  if (d.status === 'submitted') return { label: 'Submitted', tone: 'waiting' };
  if (d.via !== 'direct') return d.ready ? { label: 'Follows Apple', tone: 'waiting' } : { label: 'Needs fixes', tone: 'blocked' };
  if (!d.ready) return { label: d.blocking.length === 1 ? `Needs ${d.blocking[0].label.toLowerCase()}` : `${d.blocking.length} things to fix`, tone: 'blocked' };
  return { label: 'Ready to submit', tone: 'ready' };
}

/** The checklist's one-line summary. */
export function checklistSummary(checks: readonly FeedCheckLine[]): { text: string; state: CheckState } {
  const fails = checks.filter((c) => c.state === 'fail').length;
  const warns = checks.filter((c) => c.state === 'warn').length;
  if (fails) return { text: `${fails} ${fails === 1 ? 'problem stops' : 'problems stop'} podcast apps from taking the feed.`, state: 'fail' };
  if (warns) return { text: `The feed works. ${warns} ${warns === 1 ? 'thing' : 'things'} worth a look.`, state: 'warn' };
  return { text: 'The feed passes every check.', state: 'pass' };
}

/** What the email card says about the owner email right now. */
export function emailLine(e: EmailState): string {
  if (!e.hasEmail) return 'No owner email yet. Add one in Details: Spotify, YouTube, Amazon and Deezer send their code there.';
  if (e.mode === 'always') return `${e.address ?? 'Your email'} is in the public feed.`;
  if (e.mode === 'hidden') return 'Hidden from the feed. Directories that email a code cannot reach you until you show it.';
  if (e.visible) return `In the feed for ${e.daysLeft === 1 ? '1 more day' : `${e.daysLeft ?? 0} more days`}, then hidden by itself.`;
  return 'Was shown for a few days and is hidden again.';
}

/** Directories that email a code to the feed's owner email and still need one. */
export const needsEmail = (dirs: readonly DirectoryView[]): DirectoryView[] =>
  dirs.filter((d) => d.verify === 'email-code' && d.status !== 'live');
