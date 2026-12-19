import mongoose from 'mongoose';
import { Workspace, personalOfFilter } from '../../models/Workspace';
import { whiteLabelIncluded } from '../../config/whiteLabelPlans';
import { storedWhiteLabel, type WhiteLabelSettings } from '../../utils/whiteLabelRules';
import { planFor } from '../usage';
import { kitForHome, kitInHome } from '../brandKits';

/**
 * White label in effect for a workspace (adv-white-label): on only while the
 * workspace's owner is on a plan that includes it (config/whiteLabelPlans.ts)
 * and the owner or an admin turned it on. Every public surface asks here:
 * webinar and watch pages, the embed, registrant emails, podcast feeds, the
 * export end card (through services/growth badge decisions).
 *
 * Kept 15 s per workspace in this process: public pages read it on every
 * view; a change made here clears it at once, another instance follows
 * within the 15 s (a look, not a security decision).
 */

type Id = mongoose.Types.ObjectId;

export interface WhiteLabel {
  /** The name shown in place of Cue (page titles, emails' wordmark and From name). */
  name: string;
  senderName: string;
  logo: string;
  logoDark: string;
  accent: string;
  favicon: string;
  /** The brand kit it uses (null when the workspace has none). */
  brandId: string | null;
}

interface WsRow { _id: Id; name: string; ownerId: Id; personalOf?: Id; settings?: { whiteLabel?: unknown } }

const TTL_MS = 15_000;
const cache = new Map<string, { at: number; value: WhiteLabel | null }>();

export const clearWhiteLabelCache = (workspaceId: unknown): void => { cache.delete(String(workspaceId)); };

const ASSET = /^\/api\/setups\/assets\/[\w.-]+$/;
const hex = (v: unknown): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000');

/** Whether the workspace's owner is on a plan with white label and custom domains. */
export async function workspaceOnPlan(ws: { ownerId: unknown }): Promise<boolean> {
  return whiteLabelIncluded((await planFor(String(ws.ownerId))).id);
}

/** Where the workspace's own documents live, as the brand kit helpers read it. */
export const homeOfWorkspace = (ws: Pick<WsRow, '_id' | 'ownerId' | 'personalOf'>): { userId: unknown; workspaceId?: unknown } =>
  (ws.personalOf ? { userId: ws.ownerId } : { userId: ws.ownerId, workspaceId: ws._id });

export async function settingsOf(workspaceId: unknown): Promise<WhiteLabelSettings> {
  const ws = await Workspace.findById(workspaceId).select('settings.whiteLabel').lean<WsRow | null>();
  return storedWhiteLabel(ws?.settings?.whiteLabel);
}

async function compute(workspaceId: string): Promise<WhiteLabel | null> {
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) return null;
  const ws = await Workspace.findById(workspaceId).select('name ownerId personalOf settings.whiteLabel').lean<WsRow | null>();
  if (!ws) return null;
  const s = storedWhiteLabel(ws.settings?.whiteLabel);
  if (!s.on || !(await workspaceOnPlan(ws))) return null;
  const home = homeOfWorkspace(ws);
  const kit = (await kitInHome(home, s.brandId)) ?? (await kitForHome(home));
  const logo = typeof kit?.logo === 'string' && ASSET.test(kit.logo) ? kit.logo : '';
  const logoDark = typeof kit?.logoDark === 'string' && ASSET.test(kit.logoDark) ? kit.logoDark : '';
  const name = (kit?.name || '').trim() || ws.name;
  return { name, senderName: s.senderName || name, logo, logoDark, accent: hex(kit?.colors?.accent), favicon: s.favicon || logo, brandId: kit ? String(kit._id) : null };
}

export async function whiteLabelOf(workspaceId: unknown): Promise<WhiteLabel | null> {
  const key = String(workspaceId ?? '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await compute(key);
  if (cache.size > 2000) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** The workspace a document lives in: its own workspaceId, else its maker's personal workspace (never made here). */
export async function workspaceIdOfHome(home: { userId?: unknown; workspaceId?: unknown }): Promise<string | null> {
  if (home.workspaceId && mongoose.Types.ObjectId.isValid(String(home.workspaceId))) return String(home.workspaceId);
  if (!home.userId || !mongoose.Types.ObjectId.isValid(String(home.userId))) return null;
  const ws = await Workspace.findOne(personalOfFilter(new mongoose.Types.ObjectId(String(home.userId)))).select('_id').lean<{ _id: Id } | null>();
  return ws ? String(ws._id) : null;
}

export async function whiteLabelOfHome(home: { userId?: unknown; workspaceId?: unknown }): Promise<WhiteLabel | null> {
  const id = await workspaceIdOfHome(home);
  return id ? whiteLabelOf(id) : null;
}

/** What a public page gets: only what it draws (name, icon, logo), never settings. */
export const publicWhiteLabel = (wl: WhiteLabel | null): { name: string; favicon: string; logo: string } | null =>
  (wl ? { name: wl.name, favicon: wl.favicon, logo: wl.logo } : null);
