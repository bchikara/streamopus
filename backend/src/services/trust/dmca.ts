import mongoose from 'mongoose';
import { DmcaCase, type IDmcaCase } from '../../models/DmcaCase';
import type { ReportTarget } from '../../models/TrustReport';
import {
  isRepeatInfringer, restoreNotBefore, strikeSince, type CounterNoticeInput, type DmcaNoticeInput,
} from '../../utils/trustRules';
import { staffAudit } from './audit';
import { targetOfUrl } from './targets';
import { restore, takeDown } from './takedown';
import { suspendAccount } from './suspension';
import { isStaff } from '../support/supportStaff';
import { mailCounterToComplainant, mailRestored, mailTakenDown } from './notify';

/**
 * DMCA notices (17 USC 512(c)) and counter-notices (512(g)), the case flow in
 * models/DmcaCase.ts. A notice is resolved to Cue items by its links on
 * receipt; staff action it (every Cue item taken down, one strike on the
 * owner, the owner emailed with the counter-notice link) or reject it. The
 * owner's counter-notice is forwarded to the complainant and staff may restore
 * from `restoreAfter` (10 business days) unless the complainant says they
 * filed suit. Repeat infringers (REPEAT_INFRINGER_STRIKES upheld strikes in
 * the window) are suspended by the system, audit-logged as such.
 */

type Id = mongoose.Types.ObjectId;
type Lean = IDmcaCase & { _id: Id };
const KEEP_MS = 3 * 365 * 86_400_000;
const validId = (v: string): boolean => mongoose.Types.ObjectId.isValid(v);

/**
 * Files a notice. Its links are resolved to Cue items, and a notice naming
 * items of several owners becomes one case per owner (security review
 * 2026-12-10): each owner gets their own takedown, strike, email and
 * counter-notice, and sees only their own items. Links that are not Cue items
 * go with the first case for staff to look at. `id` is the first case,
 * `ids` all of them.
 */
export async function fileNotice(n: DmcaNoticeInput, ipHash: string): Promise<{ id: string; ids: string[]; matched: number }> {
  const targets: ReportTarget[] = [];
  for (const url of n.urls) {
    const t = await targetOfUrl(url);
    if (t) targets.push(t);
  }
  const groups = groupByOwner(targets);
  const complainant = { name: n.name, address: n.address, phone: n.phone, email: n.email, signature: n.signature, onBehalfOf: n.onBehalfOf };
  const ids: string[] = [];
  for (const g of groups) {
    const row = await DmcaCase.create({ complainant, work: n.work, urls: n.urls, targets: g.targets, ownerId: g.ownerId, ipHash });
    ids.push(String(row._id));
  }
  return { id: ids[0], ids, matched: targets.filter((t) => t.kind !== 'link').length };
}

/** One group per owner of a Cue item, in the order first named; plain links join the first group (or form one with no owner). */
export function groupByOwner(targets: ReportTarget[]): Array<{ ownerId: Id | null; targets: ReportTarget[] }> {
  const groups: Array<{ ownerId: Id | null; targets: ReportTarget[] }> = [];
  for (const t of targets.filter((x) => x.kind !== 'link' && x.ownerId)) {
    const g = groups.find((x) => String(x.ownerId) === String(t.ownerId));
    if (g) g.targets.push(t); else groups.push({ ownerId: t.ownerId as Id, targets: [t] });
  }
  const links = targets.filter((x) => x.kind === 'link' || !x.ownerId);
  if (!groups.length) return [{ ownerId: null, targets: links }];
  groups[0].targets.push(...links);
  return groups;
}

/** The case's owner is this person and owns at least one of its Cue items. */
const ownsCase = (c: Lean, userId: string): boolean =>
  String(c.ownerId) === userId && c.targets.some((t) => t.kind !== 'link' && String(t.ownerId) === userId);

export async function strikesOf(ownerId: unknown, now = Date.now()): Promise<number> {
  if (!ownerId || !validId(String(ownerId))) return 0;
  return DmcaCase.countDocuments({ ownerId, strike: true, actionedAt: { $gte: strikeSince(now) } });
}

export type CaseResult = { ok: true; case: Lean } | { ok: false; status: 400 | 404 | 409; message: string };

async function load(id: string, status?: IDmcaCase['status']): Promise<CaseResult> {
  if (!validId(id)) return { ok: false, status: 404, message: 'Notice not found' };
  const c = await DmcaCase.findById(id).lean<Lean>();
  if (!c) return { ok: false, status: 404, message: 'Notice not found' };
  if (status && c.status !== status) return { ok: false, status: 409, message: `This notice is ${c.status}, not ${status}.` };
  return { ok: true, case: c };
}

const reload = async (id: Id): Promise<CaseResult> => load(String(id));

/** A third upheld strike in the window suspends the owner (a system action in the audit log). */
async function repeatInfringerCheck(ownerId: Id, caseId: string): Promise<boolean> {
  const strikes = await strikesOf(ownerId);
  if (!isRepeatInfringer(strikes)) return false;
  // Staff accounts are never suspended automatically (suspendAccount refuses them too): logged for a person to handle.
  if (isStaff(String(ownerId))) {
    await staffAudit({ actorId: null, system: true, action: 'account.suspend-manual', userId: ownerId, ref: { kind: 'dmca', id: caseId }, detail: `repeat infringer on a staff account: ${strikes} strikes, handle by hand` });
    return false;
  }
  await staffAudit({ actorId: null, system: true, action: 'account.suspend', userId: ownerId, ref: { kind: 'dmca', id: caseId }, detail: `repeat infringer: ${strikes} strikes` });
  return (await suspendAccount(String(ownerId), 'repeat-infringer', null)).changed;
}

/** Staff: take every Cue item in the notice down and count a strike. */
export async function actionNotice(id: string, staffId: string, note: string): Promise<CaseResult & { suspended?: boolean }> {
  const got = await load(id, 'received');
  if (!got.ok) return got;
  const c = got.case;
  // Only this case's owner's items: a case never takes down someone else's (fileNotice splits by owner).
  const cue = c.targets.filter((t) => t.kind !== 'link' && c.ownerId && String(t.ownerId) === String(c.ownerId));
  if (!cue.length || !c.ownerId) return { ok: false, status: 400, message: 'None of the links is a Cue item. Reject the notice, or handle the links by hand.' };
  await staffAudit({ actorId: staffId, action: 'dmca.takedown', userId: c.ownerId, ref: { kind: 'dmca', id }, detail: note });
  for (const t of cue) await takeDown(t, { by: staffId, dmcaId: id, reason: 'copyright' });
  const now = new Date();
  await DmcaCase.updateOne({ _id: c._id, status: 'received' }, { $set: { status: 'actioned', strike: true, actionedAt: now, note, handledBy: new mongoose.Types.ObjectId(staffId) } });
  void mailTakenDown(c.ownerId, { title: cue.map((t) => t.label).join(', ').slice(0, 200), reason: 'copyright', dmcaId: id });
  const suspended = await repeatInfringerCheck(c.ownerId, id);
  return { ...(await reload(c._id)), suspended };
}

export async function rejectNotice(id: string, staffId: string, note: string): Promise<CaseResult> {
  const got = await load(id, 'received');
  if (!got.ok) return got;
  await staffAudit({ actorId: staffId, action: 'dmca.reject', userId: got.case.ownerId ?? null, ref: { kind: 'dmca', id }, detail: note });
  const now = new Date();
  await DmcaCase.updateOne({ _id: got.case._id, status: 'received' }, { $set: { status: 'rejected', note, handledBy: new mongoose.Types.ObjectId(staffId), closedAt: now, purgeAt: new Date(now.getTime() + KEEP_MS) } });
  return reload(got.case._id);
}

/** The owner's view of a notice against them (no complainant address or phone). */
export async function ownerCase(id: string, userId: string): Promise<Record<string, unknown> | null> {
  const got = await load(id);
  if (!got.ok || !ownsCase(got.case, userId)) return null;
  const c = got.case;
  return {
    id: String(c._id), status: c.status, work: c.work, complainant: c.complainant.onBehalfOf || c.complainant.name,
    items: c.targets.filter((t) => t.kind !== 'link' && String(t.ownerId) === userId).map((t) => ({ kind: t.kind, label: t.label })),
    receivedAt: c.createdAt.toISOString(), actionedAt: c.actionedAt?.toISOString() ?? null,
    counteredAt: c.counter?.at?.toISOString() ?? null, restoreAfter: c.restoreAfter?.toISOString() ?? null,
    canCounter: c.status === 'actioned',
  };
}

/** The owner's counter-notice: forwarded to the complainant; restore allowed after 10 business days. */
export async function counterNotice(id: string, userId: string, input: CounterNoticeInput): Promise<CaseResult> {
  const got = await load(id);
  if (!got.ok || !ownsCase(got.case, userId)) return { ok: false, status: 404, message: 'Notice not found' };
  if (got.case.status !== 'actioned') return { ok: false, status: 409, message: 'A counter-notice can be sent once, after the material was taken down.' };
  const now = new Date();
  const restoreAfter = restoreNotBefore(now);
  const party = { name: input.name, address: input.address, phone: input.phone, email: input.email, signature: input.signature, explanation: input.explanation };
  await staffAudit({ actorId: null, system: true, action: 'dmca.counter', userId, ref: { kind: 'dmca', id } });
  const done = await DmcaCase.updateOne({ _id: got.case._id, status: 'actioned' }, { $set: { status: 'countered', counter: { ...party, at: now, forwardedAt: now }, restoreAfter } });
  if (!done.modifiedCount) return { ok: false, status: 409, message: 'A counter-notice was already sent.' };
  const counterText = [`${input.name}`, input.address, input.phone, input.email, '', input.explanation, '',
    'I swear, under penalty of perjury, that I have a good faith belief that the material was removed or disabled as a result of mistake or misidentification.',
    'I consent to the jurisdiction of the Federal District Court for my address (or, outside the US, any judicial district in which Cue may be found) and will accept service of process from the complainant.',
    `Signed: ${input.signature}`].join('\n');
  void mailCounterToComplainant(got.case.complainant.email, { name: got.case.complainant.name, work: got.case.work, restoreAfter, counter: counterText });
  return reload(got.case._id);
}

/** Staff, after the waiting period with no word of a lawsuit: put the items back and lift the strike. */
export async function restoreAfterCounter(id: string, staffId: string, note: string, now = new Date()): Promise<CaseResult> {
  const got = await load(id, 'countered');
  if (!got.ok) return got;
  const c = got.case;
  if (c.restoreAfter && now < c.restoreAfter) return { ok: false, status: 409, message: `The complainant has until ${c.restoreAfter.toISOString().slice(0, 10)} to say they filed suit.` };
  await staffAudit({ actorId: staffId, action: 'dmca.restore', userId: c.ownerId ?? null, ref: { kind: 'dmca', id }, detail: note });
  for (const t of c.targets.filter((x) => x.kind !== 'link' && String(x.ownerId) === String(c.ownerId))) await restore(t);
  await DmcaCase.updateOne({ _id: c._id, status: 'countered' }, { $set: { status: 'restored', strike: false, note, closedAt: now, purgeAt: new Date(now.getTime() + KEEP_MS) } });
  if (c.ownerId) void mailRestored(c.ownerId, c.targets.filter((x) => x.kind !== 'link' && String(x.ownerId) === String(c.ownerId)).map((t) => t.label).join(', ').slice(0, 200));
  return reload(c._id);
}

/** Staff: the complainant says they filed suit, so the material stays down. */
export async function upholdNotice(id: string, staffId: string, note: string): Promise<CaseResult> {
  const got = await load(id, 'countered');
  if (!got.ok) return got;
  await staffAudit({ actorId: staffId, action: 'dmca.uphold', userId: got.case.ownerId ?? null, ref: { kind: 'dmca', id }, detail: note });
  const now = new Date();
  await DmcaCase.updateOne({ _id: got.case._id, status: 'countered' }, { $set: { status: 'upheld', note, closedAt: now, purgeAt: new Date(now.getTime() + KEEP_MS) } });
  return reload(got.case._id);
}

export async function listCases(view: 'open' | 'closed' | 'all', ownerId?: string): Promise<Lean[]> {
  const filter: Record<string, unknown> = view === 'open' ? { status: { $in: ['received', 'countered'] } } : view === 'closed' ? { status: { $nin: ['received', 'countered'] } } : {};
  if (ownerId && validId(ownerId)) filter.ownerId = new mongoose.Types.ObjectId(ownerId);
  return DmcaCase.find(filter).sort({ createdAt: -1 }).limit(100).lean<Lean[]>();
}
