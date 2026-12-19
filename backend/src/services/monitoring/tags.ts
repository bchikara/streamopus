import { hashId } from './scrub';

/**
 * Tags for a report: what feature, which job, and which session/recording
 * as a keyed hash (never the raw id). The key is set once at boot from the
 * server secret (monitoring/index.ts); until then a fixed dev key is used.
 */

let hashKey = 'dev';
export function setHashKey(key: string): void { if (key) hashKey = key; }

export const hashed = (id: unknown): string | undefined => hashId(id, hashKey);

const pick = (data: unknown, key: string): unknown =>
  data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined;

export function jobTags(o: { feature: string; queue: string; jobId: unknown; data: unknown }): Record<string, string | undefined> {
  const { data } = o;
  return {
    feature: o.feature,
    queue: o.queue,
    jobId: o.jobId === undefined || o.jobId === null ? undefined : String(o.jobId),
    session: hashed(pick(data, 'sessionId') ?? pick(data, 'roomName')),
    recording: hashed(pick(data, 'recordingId')),
    take: hashed(pick(data, 'takeId') ?? pick(data, 'tempRecordingId')),
    kind: typeof pick(data, 'kind') === 'string' ? String(pick(data, 'kind')) : undefined,
    // The thing the job works on (clip, quote card, episode, track), hashed like the rest.
    item: hashed(pick(data, 'clipId') ?? pick(data, 'cardId') ?? pick(data, 'episodeId') ?? pick(data, 'trackId') ?? pick(data, 'exportId')),
  };
}

/** Tags for a socket event: the event name and the session it names, hashed. */
export function socketTags(event: string, payload: unknown): Record<string, string | undefined> {
  return { feature: 'socket', event, session: hashed(pick(payload, 'sessionId') ?? pick(payload, 'roomId')) };
}
