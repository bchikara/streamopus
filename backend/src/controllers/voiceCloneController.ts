import { Request, Response } from 'express';
import { createVoice, deleteVoice, listVoices, requireConsent, voiceView, type Outcome } from '../services/voiceClone/voices';
import { consentAsk, giveConsent } from '../services/voiceClone/consent';
import { logger } from '../utils/logger';

/**
 * Voice clones and their consent (services/voiceClone/, utils/voiceConsentRules.ts).
 *
 * GET    /api/voices/clones              the current workspace's voices, the own-voice statement
 * POST   /api/voices/clones              {recordingId, trackId, name, whose: mine|someone, consent?: {agree, signedName}, subjectName?}
 * GET    /api/voices/clones/:id/consent  403 consent-required until consent is on file (the gate every use asks)
 * DELETE /api/voices/clones/:id          the maker, or an owner/admin
 * GET    /api/voice-consent/:token       signed in as the voice's owner: who asks and the phrase to say
 * POST   /api/voice-consent/:token?name= signed in as the voice's owner: the recording of the phrase (audio body, 5 MB max)
 */

const userOf = (req: Request): string => String(req.user?.userId);

function answer<T>(res: Response, out: Outcome<T>, wrap: (v: T) => Record<string, unknown>, okStatus = 200): void {
  if (out.ok) { res.status(okStatus).json({ success: true, ...wrap(out.value) }); return; }
  res.status(out.status).json({ success: false, ...(out.code ? { code: out.code } : {}), message: out.message });
}

function failed(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, { error: (error as Error).message });
  if (!res.headersSent) res.status(500).json({ success: false, message: 'Something went wrong with voices. Try again.' });
}

export const getVoiceClones = async (req: Request, res: Response): Promise<void> => {
  try { res.json({ success: true, ...(await listVoices(userOf(req))) }); } catch (e) { failed(res, 'getVoiceClones', e); }
};

export const postVoiceClone = async (req: Request, res: Response): Promise<void> => {
  try { answer(res, await createVoice(userOf(req), req.body), (v) => ({ ...v }), 201); } catch (e) { failed(res, 'postVoiceClone', e); }
};

export const getConsentState = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userOf(req);
    answer(res, await requireConsent(userId, req.params.id), (v) => ({ voice: voiceView(v, userId) }));
  } catch (e) { failed(res, 'getVoiceConsentState', e); }
};

export const deleteVoiceClone = async (req: Request, res: Response): Promise<void> => {
  try { answer(res, await deleteVoice(userOf(req), req.params.id), () => ({})); } catch (e) { failed(res, 'deleteVoiceClone', e); }
};

export const getConsentAsk = async (req: Request, res: Response): Promise<void> => {
  try { answer(res, await consentAsk(req.params.token, userOf(req)), (v) => ({ ask: v })); } catch (e) { failed(res, 'getConsentAsk', e); }
};

export const postConsent = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = Buffer.isBuffer(req.body) ? req.body : null;
    answer(res, await giveConsent(req.params.token, userOf(req), body, req.headers['content-type'], req.query.name), () => ({}));
  } catch (e) { failed(res, 'postConsent', e); }
};
