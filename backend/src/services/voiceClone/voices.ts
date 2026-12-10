import mongoose from 'mongoose';
import { VoiceClone, type IVoiceClone } from '../../models/VoiceClone';
import { Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import User from '../../models/User';
import { NOT_TRASHED } from '../../utils/trashRules';
import {
  CONSENT_LINK_DAYS, VOICE_CONSENT_VERSION, newConsentToken, ownConsentProblem, ownVoiceStatement, parseCreate, spokenConsentPhrase,
} from '../../utils/voiceConsentRules';
import { currentWorkspace, projectAccess } from '../workspaceAccess';
import { workspaceIdOfDoc } from '../activity';
import { can } from '../../utils/workspaceRoles';
import { deleteObject } from '../r2Service';
import { notify } from '../notify';
import { logger } from '../../utils/logger';

/**
 * Voice clones and their consent (utils/voiceConsentRules.ts). A voice is
 * made from one track of a take in the current workspace:
 * - "mine" needs the track to be the caller's own (recorded or added by
 *   them, Track.participantId, the same own-likeness rule as AI avatars) and
 *   the ticked statement with a typed name; a track of anyone else is
 *   refused here (403 not-own-voice), never cloned on a checkbox;
 * - "someone" needs the track's participant to be a Cue account with an
 *   email: the row waits for consent and a 7-day link goes to THEM by email
 *   and inbox (notification `voice_consent`), never to the maker (security
 *   review 2026-12-06: a link handed to the maker let them "consent" for the
 *   other person). Only that account, signed in, can give the spoken
 *   consent there (consent.ts). A guest without an account cannot be asked,
 *   so their voice cannot be cloned.
 * `requireConsent` is the one gate every use of a cloned voice must pass.
 */

type Id = mongoose.Types.ObjectId;
export type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; code?: string; message: string };

export interface VoiceView {
  id: string; name: string; whose: 'mine' | 'someone'; subjectName?: string; status: IVoiceClone['status'];
  recordingId: string; trackId: string; createdAt: string; mine: boolean;
  consent?: { method: 'checkbox' | 'spoken'; signedName: string; at: string; version: string; hasRecording: boolean };
  consentEndsAt?: string;
}

export function voiceView(v: IVoiceClone, userId: string): VoiceView {
  return {
    id: String(v._id), name: v.name, whose: v.whose, ...(v.subjectName ? { subjectName: v.subjectName } : {}), status: v.status,
    recordingId: String(v.source.recordingId), trackId: String(v.source.trackId), createdAt: v.createdAt.toISOString(), mine: String(v.userId) === userId,
    ...(v.consent ? { consent: { method: v.consent.method, signedName: v.consent.signedName, at: v.consent.at.toISOString(), version: v.consent.version, hasRecording: Boolean(v.consent.audioKey) } } : {}),
    ...(v.request ? { consentEndsAt: v.request.expiresAt.toISOString() } : {}),
  };
}

export async function listVoices(userId: string): Promise<{ voices: VoiceView[]; canCreate: boolean; statement: string; version: string }> {
  const { ws, role } = await currentWorkspace(userId);
  const rows = await VoiceClone.find({ workspaceId: ws._id }).sort({ createdAt: -1 }).limit(200);
  return { voices: rows.map((v) => voiceView(v, userId)), canCreate: can(role, 'edit'), statement: ownVoiceStatement(), version: VOICE_CONSENT_VERSION };
}

interface SourceTrack { _id: Id; recordingId: Id; participantId?: Id; s3Key?: string }

/** The track, in a take the caller may edit, in their current workspace. */
async function sourceOf(userId: string, recordingId: string, trackId: string): Promise<Outcome<{ track: SourceTrack; projectId: Id; workspaceId: Id }>> {
  const notFound = { ok: false as const, status: 404, message: 'That recording was not found.' };
  const rec = await Recording.findOne({ _id: recordingId, ...NOT_TRASHED }).select('projectId').lean<{ projectId: Id } | null>();
  if (!rec) return notFound;
  const access = await projectAccess(userId, rec.projectId, 'edit');
  if (!access.ok) return { ok: false, status: access.status, message: access.status === 404 ? notFound.message : access.message };
  const [workspaceId, { ws }] = await Promise.all([workspaceIdOfDoc(access.project), currentWorkspace(userId)]);
  if (!workspaceId || String(workspaceId) !== String(ws._id)) return notFound;
  const track = await Track.findOne({ _id: trackId, recordingId }).select('recordingId participantId s3Key').lean<SourceTrack | null>();
  if (!track?.s3Key) return { ok: false, status: 404, message: 'That track was not found.' };
  return { ok: true, value: { track, projectId: rec.projectId, workspaceId } };
}

const consentPath = (token: string): string => `/voice-consent/${token}`;

interface Subject { _id: Id; name?: string; email?: string; provider?: string }

/** The Cue account whose voice the track is, when it can be asked (has an email, not a name-only guest). */
async function askableSubject(participantId: Id | undefined): Promise<Subject | null> {
  if (!participantId) return null;
  const u = await User.findById(participantId).select('name email provider').lean<Subject | null>();
  return u?.email && u.provider !== 'guest' ? u : null;
}

/**
 * POST /api/voices/clones {recordingId, trackId, name, whose, consent?: {agree, signedName}, subjectName?}.
 * Answers the voice; for someone else's voice, who was asked (the link itself goes only to them).
 */
export async function createVoice(userId: string, body: unknown): Promise<Outcome<{ voice: VoiceView; asked?: string }>> {
  const p = parseCreate(body);
  if (!p.ok) return { ok: false, status: 400, message: p.message };
  const src = await sourceOf(userId, p.value.recordingId, p.value.trackId);
  if (!src.ok) return src;
  const own = String(src.value.track.participantId) === userId;
  const base = { workspaceId: src.value.workspaceId, userId: new mongoose.Types.ObjectId(userId), name: p.value.name, source: { recordingId: src.value.track.recordingId, trackId: src.value.track._id, projectId: src.value.projectId } };
  if (p.value.whose === 'mine') {
    if (!own) return { ok: false, status: 403, code: 'not-own-voice', message: 'This track is someone else\'s voice. Choose "Someone else" to ask them for their spoken consent.' };
    const problem = ownConsentProblem(p.value);
    if (problem) return { ok: false, status: 403, code: 'consent-required', message: problem };
    const consent = { method: 'checkbox' as const, statement: ownVoiceStatement(), version: VOICE_CONSENT_VERSION, signedName: p.value.signedName, at: new Date(), userId: base.userId };
    const v = await VoiceClone.create({ ...base, whose: 'mine', status: 'consented', consent });
    return { ok: true, value: { voice: voiceView(v, userId) } };
  }
  if (own) return { ok: false, status: 400, code: 'own-voice', message: 'This track is your own voice. Choose "My own voice".' };
  return askSomeone(userId, src.value.track.participantId, p.value.subjectName, base);
}

type Base = { workspaceId: Id; userId: Id; name: string; source: { recordingId: Id; trackId: Id; projectId: Id } };

/** Someone else's voice: a row waiting for consent, and the link sent to that person only. */
async function askSomeone(userId: string, participantId: Id | undefined, typedName: string, base: Base): Promise<Outcome<{ voice: VoiceView; asked: string }>> {
  const subject = await askableSubject(participantId);
  if (!subject) return { ok: false, status: 409, code: 'cannot-ask', message: 'This person has no Cue account to give consent from, so their voice cannot be copied.' };
  const subjectName = typedName || subject.name?.trim() || 'them';
  const maker = await User.findById(userId).select('name').lean<{ name?: string } | null>();
  const { token, hash } = newConsentToken();
  const request = { tokenHash: hash, expiresAt: new Date(Date.now() + CONSENT_LINK_DAYS * 86_400_000), phrase: spokenConsentPhrase(subjectName, maker?.name ?? '') };
  const v = await VoiceClone.create({ ...base, whose: 'someone', subjectName, subjectUserId: subject._id, status: 'awaiting-consent', request });
  await notify(String(subject._id), 'voice_consent', {
    title: `${maker?.name?.trim() || 'Someone'} asks to make an AI copy of your voice`,
    body: 'Nothing is made unless you open this, sign in and say the consent sentence yourself. Ignore it to say no.',
    link: consentPath(token), dedupeKey: `voice_consent:${String(v._id)}`,
  });
  return { ok: true, value: { voice: voiceView(v, userId), asked: subjectName } };
}

/** Every use of a cloned voice asks this first: only a voice of this workspace with consent on file passes. */
export async function requireConsent(userId: string, voiceId: unknown): Promise<Outcome<IVoiceClone>> {
  const v = typeof voiceId === 'string' && mongoose.Types.ObjectId.isValid(voiceId) ? await VoiceClone.findById(voiceId) : null;
  const { ws } = await currentWorkspace(userId);
  if (!v || String(v.workspaceId) !== String(ws._id)) return { ok: false, status: 404, message: 'That voice was not found.' };
  if (v.status !== 'consented' || !v.consent) return { ok: false, status: 403, code: 'consent-required', message: `${v.subjectName || 'The voice\'s owner'} has not given spoken consent yet. Nothing is made from this voice until they do.` };
  return { ok: true, value: v };
}

/** DELETE /api/voices/clones/:id: the maker, or an owner/admin. The consent recording goes with it. */
export async function deleteVoice(userId: string, id: unknown): Promise<Outcome<null>> {
  const v = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) ? await VoiceClone.findById(id) : null;
  const { ws, role } = await currentWorkspace(userId);
  if (!v || String(v.workspaceId) !== String(ws._id)) return { ok: false, status: 404, message: 'That voice was not found.' };
  if (String(v.userId) !== userId && !can(role, 'members')) return { ok: false, status: 403, message: 'Only the person who made it, or an owner or admin, can delete it.' };
  if (v.consent?.audioKey) await deleteObject(v.consent.audioKey).catch((e: Error) => logger.warn('Voice consent recording not deleted', { error: e.message }));
  await v.deleteOne();
  return { ok: true, value: null };
}

async function dropVoices(filter: Record<string, unknown>): Promise<void> {
  const rows = await VoiceClone.find(filter).select('consent.audioKey').lean<Array<{ consent?: { audioKey?: string } }>>();
  for (const r of rows) if (r.consent?.audioKey) await deleteObject(r.consent.audioKey).catch(() => false);
  await VoiceClone.deleteMany(filter);
}

/** Account deletion: the voices they made, with the consent recordings. */
export const forgetVoicesOf = (userId: Id | string): Promise<void> => dropVoices({ userId });

/** A removed workspace: its voices go with it. */
export const deleteVoicesOfWorkspaces = (ids: Id[]): Promise<void> => (ids.length ? dropVoices({ workspaceId: { $in: ids } }) : Promise.resolve());
