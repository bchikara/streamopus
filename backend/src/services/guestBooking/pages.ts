import { randomBytes } from 'crypto';
import mongoose from 'mongoose';
import { BookingPage, type IBookingPage } from '../../models/BookingPage';
import { Project } from '../../models/Project';
import User from '../../models/User';
import { ReleaseForm, currentVersion } from '../../models/ReleaseForm';
import { canInProject, projectAccess } from '../workspaceAccess';
import { readSlug } from '../../utils/webinarPageRules';
import {
  DEFAULTS, defaultWindows, line, LIMITS, readQuestions, readSlotSettings, type SlotSettings,
} from '../../utils/guestBookingRules';
import { canonicalTimeZone } from '../social/zonedTime';

/**
 * Booking pages, the host's side and the public view of one. One rule for
 * every host action (security review 2026-12-11): a page is managed by anyone
 * who may edit its show (projectAccess 'edit', so the show's owner can manage
 * or delete a page a teammate made); anyone else gets 404. A page whose maker
 * can no longer edit the show takes no bookings (`pageTakesBookings`). The public view carries only what a guest
 * needs to book: the page's words, length, questions and the release text.
 */

type Id = mongoose.Types.ObjectId;
export type Fail = { ok: false; status: number; message: string };
export type Done<T> = { ok: true; value: T } | Fail;
const fail = (status: number, message: string): Fail => ({ ok: false, status, message });

const asId = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

export function hostView(p: IBookingPage) {
  return {
    id: String(p._id), projectId: String(p.projectId), slug: p.slug, title: p.title, intro: p.intro, open: p.open,
    timezone: p.timezone, durationMin: p.durationMin, bufferMin: p.bufferMin, noticeHours: p.noticeHours, horizonDays: p.horizonDays,
    windows: p.windows, questions: p.questions, releaseFormId: p.releaseFormId ? String(p.releaseFormId) : null,
  };
}

/** A page this person may manage: they may edit its show. Anyone else's is null (404). */
export async function ownPage(userId: string, id: unknown): Promise<IBookingPage | null> {
  const pid = asId(id);
  const page = pid ? await BookingPage.findById(pid) : null;
  return page && (await canInProject(userId, page.projectId, 'edit')) ? page : null;
}

/** The ids of every page this person may manage (their own and those on shows they can edit). */
export async function managedPageIds(userId: string): Promise<Id[]> {
  const uid = new mongoose.Types.ObjectId(userId);
  const shows = await Project.find({ userId: uid }).distinct('_id') as Id[];
  const rows = await BookingPage.find({ $or: [{ userId: uid }, { projectId: { $in: shows } }] }).select('_id projectId').limit(200).lean<Array<{ _id: Id; projectId: Id }>>();
  const out: Id[] = [];
  for (const r of rows) if (await canInProject(userId, r.projectId, 'edit')) out.push(r._id);
  return out;
}

/** False once the page's maker can no longer edit the show (left the team, show moved): the page stops taking bookings. */
export const pageTakesBookings = (page: Pick<IBookingPage, 'userId' | 'projectId' | 'open'>): Promise<boolean> =>
  page.open ? canInProject(String(page.userId), page.projectId, 'edit') : Promise.resolve(false);

export async function listPages(userId: string) {
  const uid = new mongoose.Types.ObjectId(userId);
  const pages = await BookingPage.find({ _id: { $in: await managedPageIds(userId) } }).sort({ createdAt: 1 });
  const shows = await Project.find({ $or: [{ userId: uid }, { _id: { $in: pages.map((p) => p.projectId) } }] }).select('name').sort({ updatedAt: -1 }).limit(200).lean<Array<{ _id: Id; name: string }>>();
  return { pages: pages.map(hostView), shows: shows.map((s) => ({ id: String(s._id), name: s.name })) };
}

async function freeSlug(base: string): Promise<string> {
  const stem = (readSlug(base).ok ? base : 'guest').slice(0, 48).replace(/-+$/, '') || 'guest';
  for (let i = 0; i < 6; i++) {
    const slug = i === 0 ? stem : `${stem}-${randomBytes(2).toString('hex')}`;
    const r = readSlug(slug);
    if (r.ok && r.slug && !(await BookingPage.exists({ slug: r.slug }))) return r.slug;
  }
  return `guest-${randomBytes(4).toString('hex')}`;
}

const slugOfName = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/** A new page for a show the person can edit, open, Monday to Friday 9 to 5 in their zone. */
export async function createPage(userId: string, body: Record<string, unknown>): Promise<Done<ReturnType<typeof hostView>>> {
  const access = await projectAccess(userId, body.projectId, 'edit');
  if (!access.ok) return fail(access.status, access.message);
  if (await BookingPage.exists({ projectId: access.project._id })) return fail(409, 'This show already has a booking page.');
  const tz = canonicalTimeZone(body.timezone) ?? 'UTC';
  const name = access.project.name || 'My show';
  const page = await BookingPage.create({
    userId: new mongoose.Types.ObjectId(userId), projectId: access.project._id, slug: await freeSlug(slugOfName(name)),
    title: `Be a guest on ${name}`.slice(0, LIMITS.title), intro: '', open: true, timezone: tz, ...DEFAULTS, windows: defaultWindows(), questions: [],
  });
  return { ok: true, value: hostView(page) };
}

async function applySlug(page: IBookingPage, raw: unknown): Promise<Fail | null> {
  const r = readSlug(raw);
  if (!r.ok) return fail(400, r.message);
  if (!r.slug) return fail(400, 'The page needs an address.');
  if (r.slug !== page.slug && (await BookingPage.exists({ slug: r.slug, _id: { $ne: page._id } }))) return fail(409, 'That address is taken. Pick another.');
  page.slug = r.slug;
  return null;
}

async function applyRelease(page: IBookingPage, userId: string, raw: unknown): Promise<Fail | null> {
  if (raw === null || raw === '') { page.releaseFormId = null; return null; }
  const id = asId(raw);
  // Unchanged: keep it (a show owner saving a teammate's page). Changed: only a release the caller owns (security review 2026-12-11).
  if (id && page.releaseFormId && String(page.releaseFormId) === String(id)) return null;
  const form = id ? await ReleaseForm.findOne({ _id: id, userId: new mongoose.Types.ObjectId(userId), archivedAt: null }).select('_id').lean() : null;
  if (!form) return fail(400, 'Pick one of your releases.');
  page.releaseFormId = id;
  return null;
}

/** Changes a page's words, hours, questions, release or address; each part checked before anything is saved. */
export async function updatePage(userId: string, id: unknown, body: Record<string, unknown>): Promise<Done<ReturnType<typeof hostView>>> {
  const page = await ownPage(userId, id);
  if (!page) return fail(404, 'Booking page not found');
  const current: SlotSettings = { timezone: page.timezone, durationMin: page.durationMin, bufferMin: page.bufferMin, noticeHours: page.noticeHours, horizonDays: page.horizonDays, windows: page.windows };
  const slots = readSlotSettings(body, current);
  if (!slots.ok) return fail(400, slots.message);
  Object.assign(page, slots.value);
  if (body.title !== undefined) { const t = line(body.title, LIMITS.title); if (!t) return fail(400, 'The page needs a title.'); page.title = t; }
  if (body.intro !== undefined) page.intro = typeof body.intro === 'string' ? body.intro.replace(/\r\n?/g, '\n').trim().slice(0, LIMITS.intro) : '';
  if (body.open !== undefined) page.open = body.open === true;
  if (body.questions !== undefined) {
    const q = readQuestions(body.questions, () => `q${randomBytes(4).toString('hex')}`);
    if (!q.ok) return fail(400, q.message);
    page.questions = q.value;
  }
  const slugFail = body.slug !== undefined ? await applySlug(page, body.slug) : null;
  if (slugFail) return slugFail;
  const releaseFail = body.releaseFormId !== undefined ? await applyRelease(page, userId, body.releaseFormId) : null;
  if (releaseFail) return releaseFail;
  page.markModified('windows'); page.markModified('questions');
  await page.save();
  return { ok: true, value: hostView(page) };
}

export async function deletePage(userId: string, id: unknown): Promise<boolean> {
  const page = await ownPage(userId, id);
  if (!page) return false;
  await BookingPage.deleteOne({ _id: page._id });
  return true;
}

/** A page by its address, for guests; null when there is none. */
export async function pageBySlug(raw: unknown): Promise<IBookingPage | null> {
  const r = readSlug(raw);
  return r.ok && r.slug ? BookingPage.findOne({ slug: r.slug }) : null;
}

export async function releaseOf(formId: Id | null | undefined): Promise<{ id: string; name: string; version: number; text: string } | null> {
  if (!formId) return null;
  const form = await ReleaseForm.findById(formId).select('name versions').lean<{ _id: Id; name: string; versions: Array<{ v: number; text: string; at: Date }> }>();
  const cur = form ? currentVersion(form) : null;
  return form && cur ? { id: String(form._id), name: form.name, version: cur.v, text: cur.text } : null;
}

/** What the public page shows: no ids of the host's other things, no sessions. */
export async function publicView(page: IBookingPage) {
  const [host, show, release, open] = await Promise.all([
    User.findById(page.userId).select('name').lean<{ name?: string }>(),
    Project.findById(page.projectId).select('name').lean<{ name?: string }>(),
    releaseOf(page.releaseFormId), pageTakesBookings(page),
  ]);
  return {
    slug: page.slug, title: page.title, intro: page.intro, open, host: host?.name || 'The host', show: show?.name || page.title,
    durationMin: page.durationMin, timezone: page.timezone, questions: page.questions,
    release: release ? { name: release.name, version: release.version, text: release.text } : null,
  };
}
