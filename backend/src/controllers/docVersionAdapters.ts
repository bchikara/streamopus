import { Request } from 'express';
import mongoose from 'mongoose';
import Setup, { type ISetup } from '../models/Setup';
import Session from '../models/Session';
import Webinar, { type IWebinar } from '../models/Webinar';
import type { ISocialPost } from '../models/SocialPost';
import type { DocVersionKind } from '../models/DocVersion';
import type { DocRef } from '../services/docVersions';
import { applyScenes } from '../services/setupScenes';
import { canOnDoc } from '../services/workspaceAccess';
import { kitInHome } from '../services/brandKits';
import { refreshOverlay } from '../services/overlayLink';
import { editPost, postFor, PostError } from '../services/social/posts';
import { webinarHome } from '../services/webinarService';
import { refreshLiveSessions } from './setupController';
import { applyPageDesign } from './webinarHostController';
import type { PostSnapshot, SetupSnapshot, WebinarPageSnapshot } from '../utils/docVersionDiff';
import { pageSnapshot, postRef, postSnapshot, setupRef, setupSnapshot } from '../services/docSnapshots';

/**
 * How each kind of document is read, checked and written back for version
 * history (controllers/docVersionController.ts). `load` answers null when
 * the caller cannot see the document (404) and throws VersionDenied when
 * they can see it but not change it (403); `apply` writes a snapshot back
 * through the same rules as a normal save (scenes cleaned and pack
 * references kept, a post re-checked by its platform, a page address checked
 * for clashes, a brand kit only from the same workspace).
 */

export class VersionDenied extends Error {}
export type Applied = { ok: true } | { ok: false; status: number; message: string };
export interface Loaded { ref: DocRef; snapshot: unknown }
export interface VersionAdapter { load(req: Request, id: string, change: boolean): Promise<Loaded | null>; apply(req: Request, id: string, snapshot: unknown): Promise<Applied> }

type Id = mongoose.Types.ObjectId;
const userOf = (req: Request) => String(req.user?.userId);
const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

// ---- Setups: scenes, name, quality and brand kit (never destinations: stream keys are not history).

async function setupFor(req: Request, id: string, change: boolean): Promise<ISetup | null> {
  const setup = validId(id) ? await Setup.findById(id) : null;
  const userId = userOf(req);
  if (!setup || !(await canOnDoc(userId, setup, 'view'))) return null;
  if (change && !(await canOnDoc(userId, setup, 'edit'))) throw new VersionDenied();
  return setup;
}

const setupAdapter: VersionAdapter = {
  async load(req, id, change) {
    const s = await setupFor(req, id, change);
    return s ? { ref: setupRef(s), snapshot: setupSnapshot(s) } : null;
  },
  async apply(req, id, raw) {
    const setup = await setupFor(req, id, true);
    if (!setup) return { ok: false, status: 404, message: 'Setup not found' };
    const snap = raw as SetupSnapshot;
    const wrote = await applyScenes(setup, { scenes: snap.scenes, force: true });
    if (!wrote.ok) return wrote;
    if (snap.name) setup.name = snap.name;
    if (snap.quality === '720p' || snap.quality === '1080p') setup.quality = snap.quality;
    const kit = await kitInHome(setup, snap.brandId);
    setup.set('brandId', kit ? kit._id : undefined);
    await setup.save();
    await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
    if (setup.overlayHash) await refreshOverlay(String(setup._id));
    return { ok: true };
  },
};

// ---- Posts: the words and the time of a post that has not gone out.

async function postOf(req: Request, id: string, change: boolean): Promise<ISocialPost | null> {
  try {
    return await postFor(userOf(req), id, change);
  } catch (e) {
    if (e instanceof PostError && e.status === 403) throw new VersionDenied();
    if (e instanceof PostError) return null;
    throw e;
  }
}

const postAdapter: VersionAdapter = {
  async load(req, id, change) {
    const p = await postOf(req, id, change);
    return p ? { ref: postRef(p), snapshot: postSnapshot(p) } : null;
  },
  async apply(req, id, raw) {
    const snap = raw as PostSnapshot;
    // A time already past is not brought back: the post keeps its current time and only its words return.
    const future = snap.scheduledAt && new Date(snap.scheduledAt).getTime() > Date.now() + 60_000;
    try {
      await editPost(userOf(req), id, { fields: snap.fields, ...(future ? { when: 'at', scheduledAt: snap.scheduledAt } : {}) });
      return { ok: true };
    } catch (e) {
      if (e instanceof PostError) return { ok: false, status: e.status, message: e.message };
      throw e;
    }
  },
};

// ---- Webinar pages: the custom address, the brand kit and the page design. Owner of the session only.

async function webinarFor(req: Request, sessionId: string): Promise<{ w: IWebinar; ref: DocRef } | null> {
  if (!validId(sessionId)) return null;
  const session = await Session.findOne({ _id: sessionId, userId: userOf(req) });
  const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
  if (!session || !w) return null;
  const home = await webinarHome(session);
  const ws = home.workspaceId && validId(String(home.workspaceId)) ? new mongoose.Types.ObjectId(String(home.workspaceId)) : null;
  return { w, ref: { kind: 'webinar-page', docId: w._id as Id, workspaceId: ws, ownerId: String(session.userId) } };
}

const webinarAdapter: VersionAdapter = {
  async load(req, id) {
    const f = await webinarFor(req, id);
    return f ? { ref: f.ref, snapshot: pageSnapshot(f.w) } : null;
  },
  async apply(req, id, raw) {
    const session = validId(id) ? await Session.findOne({ _id: id, userId: userOf(req) }) : null;
    if (!session) return { ok: false, status: 404, message: 'Session not found' };
    const snap = raw as WebinarPageSnapshot;
    const r = await applyPageDesign(session, { slug: snap.slug ?? '', page: snap.page, brandId: snap.brandId });
    return typeof r === 'string' ? { ok: false, status: 409, message: r } : { ok: true };
  },
};

export const ADAPTERS: Record<DocVersionKind, VersionAdapter> = { setup: setupAdapter, post: postAdapter, 'webinar-page': webinarAdapter };
export const isVersionKind = (v: unknown): v is DocVersionKind => v === 'setup' || v === 'post' || v === 'webinar-page';
