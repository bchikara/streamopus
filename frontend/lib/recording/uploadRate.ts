import { SATURATED_BACKLOG_BYTES } from './qualityBudget';

/**
 * The last upload speed this browser measured while the upload had a pile
 * waiting (so the connection, not the recording, set the pace). Settings
 * compares it with a setting's bitrate before the take ("your last upload ran
 * at about 12 Mbps"). Kept on this computer only, as a moving average so one
 * slow minute does not stick.
 */

const KEY = 'cue:upload-rate';
const WEIGHT = 0.3;

export function noteUploadRate(bytesPerSec: number, waitingBytes: number): void {
  if (!(bytesPerSec > 0) || waitingBytes < SATURATED_BACKLOG_BYTES) return;
  try {
    const prev = lastUploadRate();
    const next = prev ? prev * (1 - WEIGHT) + bytesPerSec * WEIGHT : bytesPerSec;
    localStorage.setItem(KEY, String(Math.round(next)));
  } catch { /* not remembered */ }
}

/** Bytes a second, or null when this browser has never measured a busy upload. */
export function lastUploadRate(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}
