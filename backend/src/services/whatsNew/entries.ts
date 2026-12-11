import mongoose from 'mongoose';
import { WhatsNew, WHATS_NEW_LIMITS } from '../../models/WhatsNew';
import { UserPrefs } from '../../models/UserPrefs';
import { staffAudit } from '../trust/audit';

/**
 * The in-app "What's new" panel (Linear's changelog pattern: a quiet dot on
 * the app bar, a short dated list, each entry with one link, closable).
 * Staff write entries in the admin console; every add and removal writes a
 * staff audit line first (services/trust/audit.ts: no line, no change).
 * A person's unread count is the entries published after they last opened
 * the panel, minus the ones they dismissed.
 */

type Id = mongoose.Types.ObjectId;
const oid = (id: string) => new mongoose.Types.ObjectId(id);
const HEX = /^[a-f0-9]{24}$/i;

export interface WhatsNewEntry { id: string; title: string; body: string; link: string | null; publishedAt: string }
export interface WhatsNewView { entries: WhatsNewEntry[]; unread: number; seenAt: string | null }

/** How many entries the panel shows (newest first). */
const SHOWN = 20;

interface Row { _id: Id; title: string; body: string; link?: string | null; publishedAt: Date; removedAt?: Date | null; createdBy?: Id }
const viewOf = (r: Row): WhatsNewEntry => ({ id: String(r._id), title: r.title, body: r.body, link: r.link ?? null, publishedAt: r.publishedAt.toISOString() });

/** Control characters out (a line break kept in the body), spaces tidied. Plain text: nothing is parsed or rendered as markup. */
const plain = (v: unknown, max: number, lines: boolean): string => {
  if (typeof v !== 'string') return '';
  const kept = Array.from(v).filter((ch) => { const n = ch.charCodeAt(0); return (lines && n === 10) || (n >= 32 && n !== 127); }).join('');
  return (lines ? kept.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n') : kept.replace(/\s+/g, ' ')).trim().slice(0, max);
};

/** A path inside Cue ("/dashboard/...", never "//host") or an https address; anything else is refused. */
export function cleanLink(v: unknown): string | null | 'bad' {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > WHATS_NEW_LIMITS.link) return 'bad';
  const s = v.trim();
  if (/^\/(?![/\\])[^\s]*$/.test(s)) return s;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : 'bad';
  } catch { return 'bad'; }
}

export type EntryInput = { title: string; body: string; link: string | null };

/** The entry as typed by staff, or the reason it cannot be posted. */
export function readEntry(raw: unknown): EntryInput | string {
  const b = (raw && typeof raw === 'object' ? raw : {}) as { title?: unknown; body?: unknown; link?: unknown };
  const title = plain(b.title, WHATS_NEW_LIMITS.title, false);
  const body = plain(b.body, WHATS_NEW_LIMITS.body, true);
  const link = cleanLink(b.link);
  if (!title) return 'Give the entry a title.';
  if (!body) return 'Say what changed in a line or two.';
  if (link === 'bad') return 'The link must be a Cue path (starting with /) or an https address.';
  return { title, body, link };
}

const live = { removedAt: null };

/** What a person sees: the newest entries they have not dismissed, and how many are new since they last looked. */
export async function whatsNewFor(userId: string): Promise<WhatsNewView> {
  const prefs = await UserPrefs.findOne({ userId: oid(userId) }).select('whatsNewSeenAt whatsNewDismissed').lean<{ whatsNewSeenAt?: Date | null; whatsNewDismissed?: Id[] }>();
  const dismissed = prefs?.whatsNewDismissed ?? [];
  const rows = await WhatsNew.find({ ...live, _id: { $nin: dismissed } }).sort({ publishedAt: -1 }).limit(SHOWN).lean<Row[]>();
  const seenAt = prefs?.whatsNewSeenAt ?? null;
  const unread = rows.filter((r) => !seenAt || r.publishedAt > seenAt).length;
  return { entries: rows.map(viewOf), unread, seenAt: seenAt ? seenAt.toISOString() : null };
}

/** The panel was opened: everything published so far is read. */
export async function markSeen(userId: string, now = new Date()): Promise<void> {
  await UserPrefs.updateOne({ userId: oid(userId) }, { $max: { whatsNewSeenAt: now } }, { upsert: true });
}

/** Closes one entry for this person; unknown ids are 404 (false). Keeps the newest 200 closed ids. */
export async function dismiss(userId: string, entryId: string): Promise<boolean> {
  if (!HEX.test(entryId) || !(await WhatsNew.exists({ _id: oid(entryId), ...live }))) return false;
  await UserPrefs.updateOne({ userId: oid(userId) }, { $addToSet: { whatsNewDismissed: oid(entryId) } }, { upsert: true });
  await UserPrefs.updateOne({ userId: oid(userId), 'whatsNewDismissed.200': { $exists: true } }, { $push: { whatsNewDismissed: { $each: [], $slice: -200 } } });
  return true;
}

/** Staff list: every entry still shown, newest first, with who wrote it. */
export async function staffEntries(): Promise<Array<WhatsNewEntry & { createdBy: string }>> {
  const rows = await WhatsNew.find(live).sort({ publishedAt: -1 }).limit(100).lean<Row[]>();
  return rows.map((r) => ({ ...viewOf(r), createdBy: String(r.createdBy ?? '') }));
}

/** Staff posts an entry: the audit line first, then the entry. */
export async function addEntry(staffId: string, input: EntryInput): Promise<WhatsNewEntry> {
  const id = new mongoose.Types.ObjectId();
  await staffAudit({ actorId: staffId, action: 'whats-new.add', ref: { kind: 'whats-new', id: String(id) }, detail: input.title });
  const row = await WhatsNew.create({ _id: id, ...input, createdBy: oid(staffId), publishedAt: new Date() });
  return viewOf(row.toObject() as Row);
}

/** Staff takes an entry down for everyone: audited first; false when it is not there. */
export async function removeEntry(staffId: string, entryId: string): Promise<boolean> {
  if (!HEX.test(entryId)) return false;
  const row = await WhatsNew.findOne({ _id: oid(entryId), ...live }).select('title').lean<{ title: string }>();
  if (!row) return false;
  await staffAudit({ actorId: staffId, action: 'whats-new.remove', ref: { kind: 'whats-new', id: entryId }, detail: row.title });
  const now = new Date();
  await WhatsNew.updateOne({ _id: oid(entryId), ...live }, { $set: { removedAt: now, purgeAt: now } });
  return true;
}
