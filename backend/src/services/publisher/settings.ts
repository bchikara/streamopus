import mongoose from 'mongoose';
import { PublisherSettings, type IPublisherAccount, type PublisherMode } from '../../models/PublisherSettings';
import { PublisherDraft } from '../../models/PublisherDraft';
import { PostingSchedule } from '../../models/PostingSchedule';
import { SocialAccount } from '../../models/SocialAccount';
import { currentWorkspace, loadWorkspace, workspaceRole } from '../workspaceAccess';
import { can, type WorkspaceRole } from '../../utils/workspaceRoles';
import { accountForPublish } from '../social/accounts';
import { grants } from '../social/oauth';
import type { SocialPlatform } from '../social/types';
import { socialConfig } from '../social/config';
import { platforms } from '../social/platformRegistry';
import { llmAvailable } from '../llm';
import { logDecision } from './log';

/**
 * The Publisher's settings for the current workspace: on/off, Pause all,
 * the draft threshold, quiet hours, and each connected account's mode
 * (off, drafts for approval, autopilot), caps and autopilot bar. Any member
 * reads them; editors and up change them; autopilot needs someone who may
 * publish with that account, and posts go out with their rights.
 */

type Id = mongoose.Types.ObjectId;

export class PublisherError extends Error {
  constructor(public status: number, message: string, public code = '') { super(message); }
}

export const ACCOUNT_DEFAULTS: Omit<IPublisherAccount, 'accountId'> = { mode: 'drafts', autoThreshold: 80, dailyCap: 1, weeklyCap: 5, madeForKids: false };
export const DEFAULTS = { enabled: true, paused: false, draftThreshold: 60, quietHours: { on: true, startMinute: 22 * 60, endMinute: 8 * 60 } };

export interface SettingsLean {
  workspaceId: Id;
  enabled: boolean;
  paused: boolean;
  draftThreshold: number;
  quietHours: { on: boolean; startMinute: number; endMinute: number };
  accounts: IPublisherAccount[];
  lastRun?: { at: Date; drafted: number; autoApproved: number; skipped: number; note: string };
}

export async function loadSettings(workspaceId: Id): Promise<SettingsLean> {
  const s = await PublisherSettings.findOne({ workspaceId }).lean<SettingsLean>();
  return s ?? { workspaceId, ...DEFAULTS, accounts: [] };
}

/**
 * One account's settings. Autopilot counts only with its warning accepted
 * (`autoAckAt`): a mode stored before the warning existed is drafts, so every
 * account, new or old, asks first until someone opts in knowingly.
 */
export function accountSettings(s: Pick<SettingsLean, 'accounts'>, accountId: Id | string): IPublisherAccount {
  const found = s.accounts.find((a) => String(a.accountId) === String(accountId));
  if (!found) return { accountId: new mongoose.Types.ObjectId(String(accountId)), ...ACCOUNT_DEFAULTS };
  return found.mode === 'auto' && !found.autoAckAt ? { ...found, mode: 'drafts' } : found;
}

export const AUTO_WARNING = 'Autopilot posts to this account without asking you first.';

export interface AccountRow {
  accountId: string; name: string; platform: string; status: string;
  /** ready: posts can go; not-set-up: no credentials on this server. */
  platformState: 'ready' | 'not-set-up' | 'not-available';
  mode: PublisherMode; autoThreshold: number; dailyCap: number; weeklyCap: number; madeForKids: boolean;
  canAuto: boolean;
}

export interface PublisherView {
  workspaceId: string; enabled: boolean; paused: boolean; draftThreshold: number;
  quietHours: { on: boolean; startMinute: number; endMinute: number };
  timeZone: string | null; hasSlots: boolean; canEdit: boolean; aiCopy: boolean;
  accounts: AccountRow[];
  unavailable: Array<{ id: string; name: string }>;
  /** Every platform the Publisher can post to and its state here, so screens say Connect or Coming soon (frontend lib/availability.ts). */
  platforms: Array<{ id: string; name: string; state: 'ready' | 'not-set-up' }>;
  pending: number;
  lastRun: { at: string; drafted: number; autoApproved: number; skipped: number; note: string } | null;
}

async function editorOf(userId: string): Promise<{ wsId: Id; role: WorkspaceRole }> {
  const { ws, role } = await currentWorkspace(userId);
  return { wsId: ws._id as Id, role };
}

/**
 * Accounts the Publisher works with: the platform has a publish adapter (the
 * registry decides, so Instagram, Facebook, LinkedIn and X join YouTube and
 * TikTok; Twitch is live only) and the account was allowed to upload.
 */
export const publishable = (a: { platform: string; scopes?: string[] }): boolean => Boolean(platforms.get(a.platform)) && grants(a.platform as SocialPlatform, a.scopes ?? [], 'publish');

export async function publisherView(userId: string): Promise<PublisherView> {
  const { wsId, role } = await editorOf(userId);
  const [s, schedule, accounts, pending] = await Promise.all([
    loadSettings(wsId),
    PostingSchedule.findOne({ workspaceId: wsId }).lean<{ timeZone: string; slots: unknown[] }>(),
    SocialAccount.find({ workspaceId: wsId }).sort({ connectedAt: 1 }).lean<Array<{ _id: Id; name: string; platform: string; status: string; scopes?: string[] }>>(),
    PublisherDraft.countDocuments({ workspaceId: wsId, status: 'pending' }),
  ]);
  const info = platforms.info(socialConfig());
  const rows: AccountRow[] = [];
  for (const a of accounts.filter(publishable)) {
    const cfg = accountSettings(s, a._id);
    const state = info.find((p) => p.id === a.platform)?.state ?? 'not-available';
    rows.push({
      accountId: String(a._id), name: a.name, platform: a.platform, status: a.status, platformState: state,
      mode: cfg.mode, autoThreshold: cfg.autoThreshold, dailyCap: cfg.dailyCap, weeklyCap: cfg.weeklyCap, madeForKids: cfg.madeForKids,
      canAuto: Boolean(await accountForPublish(userId, String(a._id))),
    });
  }
  return {
    workspaceId: String(wsId), enabled: s.enabled, paused: s.paused, draftThreshold: s.draftThreshold, quietHours: s.quietHours,
    timeZone: schedule?.timeZone ?? null, hasSlots: Boolean(schedule?.slots.length), canEdit: can(role, 'edit'), aiCopy: llmAvailable(),
    accounts: rows, unavailable: info.filter((p) => p.state === 'not-available').map((p) => ({ id: p.id, name: p.name })),
    platforms: info.flatMap((p) => (p.state === 'not-available' ? [] : [{ id: p.id, name: p.name, state: p.state }])), pending,
    lastRun: s.lastRun ? { ...s.lastRun, at: s.lastRun.at.toISOString() } : null,
  };
}

const intIn = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** PUT /api/social/publisher {enabled?, draftThreshold?, quietHours?}. */
export async function saveSettings(userId: string, body: unknown): Promise<PublisherView> {
  const { wsId, role } = await editorOf(userId);
  if (!can(role, 'edit')) throw new PublisherError(403, 'Viewers cannot change the Publisher. Ask an admin for Editor access.');
  const b = (body && typeof body === 'object' ? body : {}) as { enabled?: unknown; draftThreshold?: unknown; quietHours?: unknown };
  const set: Record<string, unknown> = { userId: new mongoose.Types.ObjectId(userId) };
  if (b.enabled !== undefined) { if (typeof b.enabled !== 'boolean') throw new PublisherError(400, 'Say on or off.'); set.enabled = b.enabled; }
  if (b.draftThreshold !== undefined) {
    const t = intIn(b.draftThreshold, 0, 100);
    if (t === null) throw new PublisherError(400, 'The score bar is a whole number from 0 to 100.');
    set.draftThreshold = t;
  }
  if (b.quietHours !== undefined) {
    const q = (b.quietHours && typeof b.quietHours === 'object' ? b.quietHours : {}) as { on?: unknown; startMinute?: unknown; endMinute?: unknown };
    const start = intIn(q.startMinute, 0, 1439);
    const end = intIn(q.endMinute, 0, 1439);
    if (typeof q.on !== 'boolean' || start === null || end === null) throw new PublisherError(400, 'Quiet hours need on or off, a start and an end.');
    set.quietHours = { on: q.on, startMinute: start, endMinute: end };
  }
  await PublisherSettings.updateOne({ workspaceId: wsId }, { $set: set }, { upsert: true, setDefaultsOnInsert: true });
  await logDecision({ workspaceId: wsId, kind: 'settings', userId, message: settingsLine(set) });
  return publisherView(userId);
}

function settingsLine(set: Record<string, unknown>): string {
  const parts: string[] = [];
  if (set.enabled !== undefined) parts.push(set.enabled ? 'Publisher turned on' : 'Publisher turned off');
  if (set.draftThreshold !== undefined) parts.push(`drafts clips scoring ${String(set.draftThreshold)} or more`);
  if (set.quietHours) parts.push('quiet hours changed');
  return parts.length ? `${parts.join('; ')}.` : 'Settings saved.';
}

interface AccountBody { mode?: unknown; autoThreshold?: unknown; dailyCap?: unknown; weeklyCap?: unknown; madeForKids?: unknown; acknowledge?: unknown }

function accountPatch(b: AccountBody, cur: IPublisherAccount): IPublisherAccount {
  const mode = b.mode === undefined ? cur.mode : b.mode;
  if (mode !== 'off' && mode !== 'drafts' && mode !== 'auto') throw new PublisherError(400, 'Pick Off, Drafts or Autopilot.');
  const num = (v: unknown, lo: number, hi: number, fallback: number, what: string): number => {
    if (v === undefined) return fallback;
    const n = intIn(v, lo, hi);
    if (n === null) throw new PublisherError(400, `${what} is a whole number from ${lo} to ${hi}.`);
    return n;
  };
  return {
    accountId: cur.accountId, mode,
    autoThreshold: num(b.autoThreshold, 0, 100, cur.autoThreshold, 'The autopilot bar'),
    dailyCap: num(b.dailyCap, 0, 20, cur.dailyCap, 'Posts a day'),
    weeklyCap: num(b.weeklyCap, 0, 100, cur.weeklyCap, 'Posts a week'),
    madeForKids: b.madeForKids === undefined ? cur.madeForKids : b.madeForKids === true,
    setBy: cur.setBy,
    ...(cur.autoAckAt ? { autoAckAt: cur.autoAckAt } : {}),
  };
}

/** PUT /api/social/publisher/accounts/:id {mode?, autoThreshold?, dailyCap?, weeklyCap?, madeForKids?, acknowledge?}; turning autopilot on needs acknowledge: true (the warning was shown). */
export async function saveAccount(userId: string, accountId: string, body: unknown): Promise<PublisherView> {
  const { wsId, role } = await editorOf(userId);
  if (!can(role, 'edit')) throw new PublisherError(403, 'Viewers cannot change the Publisher. Ask an admin for Editor access.');
  const acc = mongoose.Types.ObjectId.isValid(accountId) ? await SocialAccount.findOne({ _id: accountId, workspaceId: wsId }).lean<{ _id: Id; name: string }>() : null;
  if (!acc) throw new PublisherError(404, 'That account is not connected to this workspace.');
  const s = await loadSettings(wsId);
  const b = (body && typeof body === 'object' ? body : {}) as AccountBody;
  const cur = accountSettings(s, acc._id);
  const next = accountPatch(b, cur);
  if (next.mode === 'auto') {
    if (!(await accountForPublish(userId, accountId))) throw new PublisherError(403, 'Only someone who may publish with this account can turn on autopilot.');
    if (cur.mode !== 'auto') {
      if (b.acknowledge !== true) throw new PublisherError(400, `${AUTO_WARNING} Confirm to turn it on.`, 'acknowledge-auto');
      next.autoAckAt = new Date();
    }
    next.setBy = new mongoose.Types.ObjectId(userId);
  } else {
    delete next.autoAckAt;
  }
  await PublisherSettings.updateOne({ workspaceId: wsId }, { $setOnInsert: { workspaceId: wsId }, $pull: { accounts: { accountId: acc._id } } }, { upsert: true, setDefaultsOnInsert: true });
  await PublisherSettings.updateOne({ workspaceId: wsId }, { $push: { accounts: next }, $set: { userId: new mongoose.Types.ObjectId(userId) } });
  const modeWord = next.mode === 'auto' ? 'autopilot (posts approved by its rules go out by themselves)' : next.mode === 'drafts' ? 'drafts for approval' : 'off';
  await logDecision({ workspaceId: wsId, kind: 'settings', userId, accountId: acc._id, message: `${acc.name}: ${modeWord}; at most ${next.dailyCap} a day and ${next.weeklyCap} a week${next.mode === 'auto' ? `; autopilot approves clips scoring ${next.autoThreshold} or more` : ''}.` });
  return publisherView(userId);
}

/** Whether a person still may act for the Publisher in this workspace (editor or up). */
export async function mayEdit(workspaceId: Id, userId: string | Id | undefined): Promise<boolean> {
  if (!userId) return false;
  const ws = await loadWorkspace(workspaceId);
  return Boolean(ws && can(await workspaceRole(ws, String(userId)), 'edit'));
}
