/**
 * A post's status in plain words (Vercel's deploy states, Descript's publish
 * panel): one short label, one calm line, and whether it is still moving.
 * Red is kept for a real failure. Pure, so the check can pin the words.
 */

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
/** `held`: kept in the queue until an account is reconnected (amber, not red: nothing is lost). */
export type Tone = 'quiet' | 'busy' | 'done' | 'failed' | 'held';
/** Why a post failed, as the server sorts it: which fix to offer. */
export type FailureKind = 'reconnect' | 'policy' | 'gave-up' | 'other';
/** The one fix a post's row offers, by its state (Buffer's failed post: the reason and its fix). */
export type PostFix = 'reconnect' | 'edit' | 'retry';

export interface StatusWords { label: string; line: string; tone: Tone; moving: boolean }

interface PostLike {
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
  status: PostStatus;
  progress: number;
  scheduledAt: string | null;
  error?: string;
  privacy: string;
  hold?: 'reconnect' | 'suspended' | 'trash' | 'approval';
  failureKind?: FailureKind;
  nextTryAt?: string;
}

const NAME = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' } as const;

export function whenText(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const same = new Date(now).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return same ? `today at ${time}` : `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`;
}

/** "at 3:41 PM" today, "on Fri, Dec 12 at 3:41 PM" another day. */
export function atText(iso: string, now = Date.now()): string {
  const w = whenText(iso, now);
  return w.startsWith('today ') ? w.slice('today '.length) : `on ${w}`;
}

/** Held for a reconnect, or a short failure Cue retries by itself: said calmly, without counters. */
function pausedWords(p: PostLike, on: string, now: number): StatusWords | null {
  if (p.status === 'failed' || p.status === 'published' || p.status === 'cancelled' || p.status === 'inbox') return null;
  if (p.hold === 'suspended') {
    return { label: 'Paused', line: p.error || 'Paused while the account is suspended.', tone: 'held', moving: false };
  }
  // Its recording is in the Trash (backend social/trashHold.ts): held, amber, back on restore (Google Drive / Buffer pause what depends on a trashed item).
  if (p.hold === 'trash') {
    return { label: 'Held: recording in Trash', line: 'Its recording is in the Trash, so it will not go out. Restore the recording in Library > Trash and it goes out on its own time.', tone: 'held', moving: false };
  }
  // "Approval required before posting" (backend approvals/postGate.ts): amber, goes once approved.
  if (p.hold === 'approval') {
    return { label: 'Waiting for approval', line: 'This workspace needs posts approved first. It goes out once an owner, admin or the person asked approves it.', tone: 'held', moving: false };
  }
  if (p.hold === 'reconnect') {
    return { label: 'Waiting for reconnect', line: p.error || `Waiting for you to reconnect ${on}. It stays in the queue and goes out once you do.`, tone: 'held', moving: false };
  }
  if (p.nextTryAt && (p.status === 'uploading' || p.status === 'processing' || p.status === 'waiting')) {
    const why = p.error || `Couldn't reach ${on}.`;
    return { label: 'Retrying', line: `${why.replace(/\.?\s*$/, '.')} Cue tries again ${atText(p.nextTryAt, now)}.`, tone: 'quiet', moving: true };
  }
  return null;
}

/** What the row offers to fix a held or failed post, main fix first. */
export function postFixes(p: Pick<PostLike, 'status' | 'hold' | 'failureKind'>): PostFix[] {
  if (p.hold === 'trash' || p.hold === 'approval') return [];
  if (p.hold === 'reconnect' && p.status !== 'failed' && p.status !== 'cancelled' && p.status !== 'published') return ['reconnect'];
  if (p.status !== 'failed') return [];
  if (p.failureKind === 'reconnect') return ['reconnect'];
  if (p.failureKind === 'policy') return ['edit', 'retry'];
  return ['retry'];
}

export function statusWords(p: PostLike, now = Date.now()): StatusWords {
  const on = NAME[p.platform];
  const paused = pausedWords(p, on, now);
  if (paused) return paused;
  switch (p.status) {
    case 'scheduled':
      return p.scheduledAt && new Date(p.scheduledAt).getTime() > now
        ? { label: 'Scheduled', line: `Goes to ${on} ${whenText(p.scheduledAt, now)}.`, tone: 'quiet', moving: false }
        : { label: 'Starting', line: `Getting ready to send it to ${on}.`, tone: 'busy', moving: true };
    case 'waiting': return { label: 'Waiting', line: p.error || `Waiting for ${on}.`, tone: 'quiet', moving: true };
    case 'uploading': return { label: `Uploading ${Math.round(Math.min(1, Math.max(0, p.progress)) * 100)}%`, line: p.error || `Sending the video to ${on}.`, tone: 'busy', moving: true };
    case 'processing': return { label: `Processing on ${on}`, line: p.error || `${on} has the video and is getting it ready.`, tone: 'busy', moving: true };
    case 'published': return { label: 'Published', line: p.privacy === 'private' ? `On ${on} as private.` : p.privacy === 'SELF_ONLY' ? `On ${on}, visible only to you.` : `Live on ${on}.`, tone: 'done', moving: false };
    case 'inbox': return { label: 'In your TikTok drafts', line: 'Open TikTok to finish and post it.', tone: 'done', moving: false };
    case 'failed': return { label: 'Failed', line: p.error || `${on} did not take it.`, tone: 'failed', moving: false };
    case 'cancelled': return { label: 'Cancelled', line: p.error || 'It was not sent.', tone: 'quiet', moving: false };
  }
}

/** Groups posts by day for the calendar list: scheduled ones by their time, others by when they were made. */
export function byDay<T extends { scheduledAt: string | null; createdAt: string }>(posts: T[], now = Date.now()): Array<{ label: string; posts: T[] }> {
  const at = (p: T) => new Date(p.scheduledAt ?? p.createdAt).getTime();
  const sorted = [...posts].sort((a, b) => at(b) - at(a));
  const days: Array<{ label: string; posts: T[] }> = [];
  const today = new Date(now).toDateString();
  const tomorrow = new Date(now + 86_400_000).toDateString();
  const yesterday = new Date(now - 86_400_000).toDateString();
  for (const p of sorted) {
    const d = new Date(at(p));
    const key = d.toDateString();
    const label = key === today ? 'Today' : key === tomorrow ? 'Tomorrow' : key === yesterday ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    const last = days[days.length - 1];
    if (last?.label === label) last.posts.push(p); else days.push({ label, posts: [p] });
  }
  return days;
}
