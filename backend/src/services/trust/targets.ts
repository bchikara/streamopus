import mongoose from 'mongoose';
import Webinar from '../../models/Webinar';
import Session from '../../models/Session';
import { Edit, Export, Recording } from '../../models/Project';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { ShareLink } from '../../models/ShareLink';
import type { ReportTarget } from '../../models/TrustReport';
import { openByToken } from '../webinarWatch';
import { hashReviewToken, looksLikeToken as looksLikeReview } from '../../utils/reviewToken';
import { parseCueLink, type CueLink } from '../../utils/trustRules';

/**
 * What a report or a DMCA link points at, worked out on the server from what
 * the public page knows (its watch or review token, its public id, a feed
 * address) and stored by ids only. The token itself is never kept: it is a
 * key to the page. Anything that is not a Cue page is kept as a plain link
 * for staff to look at by hand.
 */

type Id = mongoose.Types.ObjectId;
const SLUG = /^[A-Za-z0-9_-]{8,32}$/;
const GUID = /^[0-9a-f-]{36}$/;

async function webinarTarget(w: { _id: Id; userId: Id; sessionId: Id } | null): Promise<ReportTarget | null> {
  if (!w) return null;
  const s = await Session.findById(w.sessionId).select('name').lean<{ name?: string }>();
  return { kind: 'webinar', id: w._id, ownerId: w.userId, label: s?.name || 'Event' };
}

async function reviewTarget(token: string): Promise<ReportTarget | null> {
  if (!looksLikeReview(token)) return null;
  const share = await ShareLink.findOne({ tokenHash: hashReviewToken(token) }).select('recordingId editId exportId ownerId').lean<{ recordingId: Id; editId?: Id; exportId?: Id; ownerId: Id }>();
  if (!share) return null;
  const editId = share.editId ?? (share.exportId ? (await Export.findById(share.exportId).select('editId').lean<{ editId?: Id }>())?.editId : undefined);
  const label = editId
    ? (await Edit.findById(editId).select('name').lean<{ name?: string }>())?.name
    : (await Recording.findById(share.recordingId).select('name').lean<{ name?: string }>())?.name;
  return { kind: 'review', id: share.recordingId, ...(editId ? { editId } : {}), ownerId: share.ownerId, label: label || 'Shared video' };
}

async function podcastTarget(slug: string, guid?: string): Promise<ReportTarget | null> {
  if (!SLUG.test(slug)) return null;
  const p = await Podcast.findOne({ slug }).select('userId title').lean<{ _id: Id; userId: Id; title: string }>();
  if (!p) return null;
  if (!guid) return { kind: 'podcast', id: p._id, ownerId: p.userId, label: p.title };
  if (!GUID.test(guid)) return null;
  const e = await PodcastEpisode.findOne({ podcastId: p._id, guid }).select('title').lean<{ _id: Id; title: string }>();
  return e ? { kind: 'episode', id: e._id, ownerId: p.userId, label: `${p.title}: ${e.title}` } : null;
}

async function fromLink(link: CueLink): Promise<ReportTarget | null> {
  switch (link.kind) {
    case 'webinar': { const o = await openByToken(link.token, { held: true }); return o ? webinarTarget({ _id: o.w._id as Id, userId: o.w.userId, sessionId: o.w.sessionId }) : null; }
    case 'register': return webinarTarget(await Webinar.findOne({ publicId: link.publicId }).select('userId sessionId').lean<{ _id: Id; userId: Id; sessionId: Id }>());
    case 'review': return reviewTarget(link.token);
    case 'episode': return podcastTarget(link.slug, link.guid);
    case 'podcast': return podcastTarget(link.slug);
  }
}

/** A plain link that is not a Cue page: kept for staff, never fetched. */
function plainLink(url: string): ReportTarget | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return { kind: 'link', url: u.toString().slice(0, 2048), label: u.toString().slice(0, 300) };
  } catch { return null; }
}

/** From a link (DMCA notices, the /report page): a Cue item, a plain link, or null when it is not a link at all. */
export async function targetOfUrl(url: string): Promise<ReportTarget | null> {
  const link = parseCueLink(url);
  if (link) return (await fromLink(link)) ?? plainLink(url);
  return plainLink(url);
}

/**
 * From the Report link on a page: `{kind:'webinar', token}`, `{kind:'register', id}`,
 * `{kind:'review', token}`, `{kind:'episode', slug, guid}`, `{kind:'podcast', slug}`
 * or `{kind:'link', url}`. Only these fields are read.
 */
export async function targetOfReport(body: unknown): Promise<ReportTarget | null> {
  const t = (body && typeof body === 'object' ? (body as { target?: unknown }).target : null) as Record<string, unknown> | null;
  if (!t || typeof t !== 'object') return null;
  const str = (k: string) => (typeof t[k] === 'string' ? (t[k] as string).slice(0, 2048) : '');
  switch (t.kind) {
    case 'webinar': return fromLink({ kind: 'webinar', token: str('token') });
    case 'register': return fromLink({ kind: 'register', publicId: str('id').slice(0, 64) });
    case 'review': return fromLink({ kind: 'review', token: str('token') });
    case 'episode': return fromLink({ kind: 'episode', slug: str('slug'), guid: str('guid') });
    case 'podcast': return fromLink({ kind: 'podcast', slug: str('slug') });
    case 'link': return targetOfUrl(str('url'));
    default: return null;
  }
}
