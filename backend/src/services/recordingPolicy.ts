import mongoose from 'mongoose';
import Webinar from '../models/Webinar';
import { recordingPolicyOf, RECORDING_POLICY_DEFAULTS, type RecordingPolicy } from '../utils/recordingPolicy';

/**
 * The recording policy of a session (utils/recordingPolicy.ts), from its
 * webinar; a session without one records as before. Read fresh on every
 * recording action and segment upload: a host tightening it mid-show takes
 * effect on the next press.
 */
export async function policyForSession(sessionId: unknown): Promise<RecordingPolicy> {
  if (typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) return RECORDING_POLICY_DEFAULTS;
  const w = await Webinar.findOne({ sessionId }).select('recordingPolicy').lean<{ recordingPolicy?: unknown }>();
  return recordingPolicyOf(w?.recordingPolicy);
}
