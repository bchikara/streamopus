import type { IPublisherDraft } from '../../models/PublisherDraft';
import type { ISocialPost } from '../../models/SocialPost';
import type { IEngageComment } from '../../models/EngageComment';
import { platforms } from '../social/platformRegistry';
import { PLATFORM_NAME, isPublishPlatform } from '../social/types';

/**
 * One line of the AI activity log per worker action (list.ts), in plain
 * words: what the worker did, what was sent, who approved it, where to see
 * it, and the one undo it still allows. Undo kinds:
 *   reject      a Publisher draft still waiting for approval
 *   unschedule  a Publisher post still waiting to go out (it is cancelled)
 *   delete      a published post, on a platform whose API allows deleting
 *   dismiss     an Engager reply draft not sent yet
 */

export type UndoAction = 'reject' | 'unschedule' | 'delete' | 'dismiss';
export type Names = Map<string, string>;

export interface ActivityEntry {
  id: string;
  kind: 'clips' | 'posts' | 'replies' | 'edits';
  worker: 'Clipper' | 'Publisher' | 'Engager' | 'Editor';
  at: string;
  title: string;
  /** What was proposed or sent, short. */
  detail?: string;
  state: string;
  /** Who approved it: a person, autopilot, or nobody yet. */
  approvedBy?: string;
  /** Where to see it: an app path, or the post on the platform. */
  link?: { href: string; label: string; external: boolean };
  undo?: { action: UndoAction; target: string; label: string };
  /** Why there is no undo, when that is worth saying ("Delete it on Instagram"). */
  undoNote?: string;
}

/** An "Ask the editor" request with what the person applied from it (services/editAssist). */
export interface EditRunRow { id: string; editId: string; editName: string; prompt: string; source: 'rules' | 'ai'; proposals: number; applied: Array<{ title: string }>; at: Date; by?: string }

export function entryOfEditRun(r: EditRunRow, names: Names): ActivityEntry {
  const n = r.applied.length;
  const titles = r.applied.slice(0, 3).map((a) => a.title).join('; ');
  return {
    id: `edits:${r.id}`, kind: 'edits', worker: 'Editor', at: r.at.toISOString(),
    title: `Applied ${n} of ${r.proposals} suggested ${r.proposals === 1 ? 'edit' : 'edits'} to ${r.editName || 'an edit'}`,
    detail: short(`Asked "${r.prompt}" (${r.source === 'ai' ? 'AI' : 'Cue rules'}). ${titles}`, 200),
    state: 'Applied', approvedBy: r.by ? names.get(r.by) : undefined,
    link: { href: `/dashboard/edit/${r.editId}`, label: 'Open the edit', external: false },
    undoNote: 'Undo it in the editor (Edit > Undo, or bring a cut back from the cut itself).',
  };
}

export interface ClipGroup { recordingId: string; takeName: string; count: number; top: number; at: Date }

export const platformName = (p: string): string => (isPublishPlatform(p) ? PLATFORM_NAME[p] : p);
/** Can the platform's adapter take a published post down (social/platformRemove.ts)? */
export const canRemoveOn = (platform: string): boolean => Boolean(platforms.get(platform)?.remove);

const short = (s: unknown, n = 140): string | undefined => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  return t ? (t.length > n ? `${t.slice(0, n - 1)}…` : t) : undefined;
};

export function entryOfClips(g: ClipGroup): ActivityEntry {
  return {
    id: `clips:${g.recordingId}`, kind: 'clips', worker: 'Clipper', at: g.at.toISOString(),
    title: `Proposed ${g.count} ${g.count === 1 ? 'clip' : 'clips'} from ${g.takeName}`,
    detail: `Best scored ${g.top} of 100. Proposals only: nothing is posted from them without approval.`,
    state: 'Proposed',
    link: { href: `/dashboard/library/rec-${g.recordingId}`, label: 'Open the take', external: false },
  };
}

function postState(p: ISocialPost): string {
  if (p.removedAt) return `Deleted from ${platformName(p.platform)}`;
  if (p.hold === 'trash') return 'Held: its recording is in the Trash';
  switch (p.status) {
    case 'scheduled': return p.scheduledAt ? `Scheduled for ${p.scheduledAt.toISOString()}` : 'Going out now';
    case 'waiting': return 'Waiting to go out';
    case 'uploading': case 'processing': return 'Going out now';
    case 'published': return `Published on ${platformName(p.platform)}`;
    case 'inbox': return 'In the TikTok inbox';
    case 'failed': return 'Did not go out';
    default: return 'Unscheduled';
  }
}

function postUndo(p: ISocialPost, canUndo: boolean): Pick<ActivityEntry, 'undo' | 'undoNote'> {
  if (['scheduled', 'waiting'].includes(p.status)) return canUndo ? { undo: { action: 'unschedule', target: String(p._id), label: 'Unschedule' } } : {};
  if (p.status !== 'published' || p.removedAt) return {};
  if (!canRemoveOn(p.platform)) return { undoNote: `${platformName(p.platform)} does not let apps delete posts. Delete it on ${platformName(p.platform)}.` };
  return canUndo ? { undo: { action: 'delete', target: String(p._id), label: `Delete from ${platformName(p.platform)}` } } : {};
}

function approver(d: IPublisherDraft, names: Names): string | undefined {
  if (d.status === 'pending') return 'Waiting for approval';
  if (d.auto) return 'Autopilot (approved by its rules)';
  if (d.status === 'rejected') return d.decidedBy ? `Rejected by ${names.get(String(d.decidedBy)) ?? 'a teammate'}` : 'Rejected';
  return d.decidedBy ? names.get(String(d.decidedBy)) ?? 'A teammate' : undefined;
}

export function entryOfDraft(d: IPublisherDraft, post: ISocialPost | undefined, names: Names, canUndo: boolean): ActivityEntry {
  const f = d.fields as Record<string, unknown>;
  const words = short(f.title) ?? short(f.caption) ?? short(f.commentary) ?? short(f.text) ?? short(f.description);
  const base: ActivityEntry = {
    id: `draft:${String(d._id)}`, kind: 'posts', worker: 'Publisher', at: d.createdAt.toISOString(),
    title: `Drafted a ${platformName(d.platform)} post for ${d.accountName} from "${d.clipTitle || 'a clip'}"`,
    detail: words ? `${d.copyBy === 'ai' ? 'AI-written' : 'Written by rules'}: ${words}` : undefined,
    state: d.status === 'pending' ? 'Waiting for approval' : d.status === 'rejected' ? 'Rejected' : d.status === 'failed' ? `Not sent: ${d.error ?? 'it failed'}` : 'Approved',
    approvedBy: approver(d, names),
    link: { href: '/dashboard/publish', label: 'Open in Publish', external: false },
  };
  if (d.status === 'pending') return canUndo ? { ...base, undo: { action: 'reject', target: String(d._id), label: 'Reject draft' } } : base;
  if (!post) return base;
  const link = post.url && post.status === 'published' && !post.removedAt ? { href: post.url, label: `See it on ${platformName(post.platform)}`, external: true } : base.link;
  const removed = post.removedAt ? `; deleted by ${names.get(String(post.removedBy)) ?? 'a teammate'}` : '';
  return { ...base, state: `${postState(post)}${removed}`, link, ...postUndo(post, canUndo) };
}

export function entryOfReply(c: IEngageComment, names: Names, canUndo: boolean): ActivityEntry {
  const who = c.author.handle ? `@${c.author.handle.replace(/^@/, '')}` : 'a viewer';
  const base = { id: `reply:${String(c._id)}`, kind: 'replies' as const, worker: 'Engager' as const, at: c.updatedAt.toISOString(), link: { href: '/dashboard/publish?tab=comments', label: 'Open Comments', external: false } };
  if (c.reply?.text) {
    const by = c.reply.by === 'autopilot' ? 'Autopilot (thank-you only)' : names.get(String(c.reply.userId)) ?? 'A teammate';
    return { ...base, title: `Reply sent to ${who} on ${platformName(c.platform)}`, detail: short(c.reply.text), state: 'Sent', approvedBy: by, undoNote: `Remove a sent reply on ${platformName(c.platform)}.` };
  }
  const open = c.status === 'new' && c.draft?.text !== undefined;
  return {
    ...base, title: `Drafted a reply to ${who} on ${platformName(c.platform)}`, detail: short(c.draft?.text),
    state: open ? 'Waiting for you' : 'Not sent', approvedBy: open ? 'Waiting for approval' : undefined,
    ...(open && canUndo ? { undo: { action: 'dismiss' as const, target: String(c._id), label: 'Dismiss reply' } } : {}),
  };
}
