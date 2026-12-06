import { createHash } from 'crypto';
import { VoiceClone } from '../../models/VoiceClone';
import User from '../../models/User';
import {
  CONSENT_AUDIO_MAX_BYTES, CONSENT_AUDIO_MIN_BYTES, VOICE_CONSENT_VERSION, cleanName, consentAudioType, hashToken, isConsentToken,
} from '../../utils/voiceConsentRules';
import { deleteObject, putBuffer } from '../r2Service';
import { logger } from '../../utils/logger';
import type { Outcome } from './voices';

/**
 * The consent link (no sign-in; the token is the permission, only its sha256
 * is stored, 7 days, single use): the voice's owner reads the phrase out
 * loud in the browser, the recording is uploaded here and kept with the
 * voice as the proof, and the voice becomes usable. Holding the link proves
 * nothing about identity on its own, so the maker is told to send it only
 * to that person, and the recording itself is what can be checked later.
 */

const gone = { ok: false as const, status: 404, message: 'This consent link is not valid any more. Ask for a new one.' };

async function openRequest(token: unknown) {
  if (!isConsentToken(token)) return null;
  const v = await VoiceClone.findOne({ 'request.tokenHash': hashToken(token), status: 'awaiting-consent' });
  if (!v?.request || v.request.expiresAt.getTime() < Date.now()) return null;
  return v;
}

export interface ConsentAsk { subjectName: string; makerName: string; phrase: string; endsAt: string }

/** GET /api/voice-consent/:token: who asks, for whose voice, and the phrase to say. */
export async function consentAsk(token: unknown): Promise<Outcome<ConsentAsk>> {
  const v = await openRequest(token);
  if (!v?.request) return gone;
  const maker = await User.findById(v.userId).select('name').lean<{ name?: string } | null>();
  return { ok: true, value: { subjectName: v.subjectName ?? '', makerName: maker?.name ?? 'Someone', phrase: v.request.phrase, endsAt: v.request.expiresAt.toISOString() } };
}

/** POST /api/voice-consent/:token?name= with the recording of the phrase as the body. */
export async function giveConsent(token: unknown, audio: Buffer | null, contentType: unknown, name: unknown): Promise<Outcome<{ ok: true }>> {
  const v = await openRequest(token);
  if (!v?.request) return gone;
  const signedName = cleanName(name);
  if (!signedName) return { ok: false, status: 400, message: 'Type your full name.' };
  const type = consentAudioType(contentType);
  if (!type || !audio || audio.length < CONSENT_AUDIO_MIN_BYTES || audio.length > CONSENT_AUDIO_MAX_BYTES) {
    return { ok: false, status: 400, message: 'Record yourself saying the sentence, then send it.' };
  }
  const sha = createHash('sha256').update(audio).digest('hex');
  const key = `voice-consent/${String(v._id)}/${sha}.${type.split('/')[1].replace('x-', '')}`;
  await putBuffer(key, audio, type);
  const consent = { method: 'spoken' as const, statement: v.request.phrase, version: VOICE_CONSENT_VERSION, signedName, at: new Date(), audioKey: key, audioSha256: sha };
  // Single use: only the row still waiting on this very token is changed.
  const done = await VoiceClone.updateOne({ _id: v._id, status: 'awaiting-consent', 'request.tokenHash': v.request.tokenHash }, { $set: { status: 'consented', consent }, $unset: { request: '' } });
  if (!done.modifiedCount) {
    await deleteObject(key).catch(() => false);
    return gone;
  }
  logger.info('Voice consent recorded', { voiceId: String(v._id) });
  return { ok: true, value: { ok: true } };
}
