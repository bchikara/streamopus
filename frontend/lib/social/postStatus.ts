/**
 * A post's status in plain words (Vercel's deploy states, Descript's publish
 * panel): one short label, one calm line, and whether it is still moving.
 * Red is kept for a real failure. Pure, so the check can pin the words.
 */

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
export type Tone = 'quiet' | 'busy' | 'done' | 'failed';

export interface StatusWords { label: string; line: string; tone: Tone; moving: boolean }

interface PostLike {
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
  status: PostStatus;
  progress: number;
  scheduledAt: string | null;
  error?: string;
  privacy: string;
}

const NAME = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' } as const;

export function whenText(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const same = new Date(now).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return same ? `today at ${time}` : `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`;
}

export function statusWords(p: PostLike, now = Date.now()): StatusWords {
  const on = NAME[p.platform];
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
