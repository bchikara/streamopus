import { asRecord, asString } from '../types';
import { nextNumber, onReset, reply, type Req } from './fakeState';

/**
 * Fake YouTube Live (liveStreams, liveBroadcasts insert/list/update/delete/
 * bind/transition) for the stub (SOCIAL_STUB, never in production), so going
 * live by signing in and scheduled listings (stream-titles-schedule) run
 * with no network. `fakeBroadcasts()` lets a test see what is on the
 * "channel": created, moved, bound, deleted.
 */

export interface FakeBroadcast { id: string; title: string; description: string; privacy: string; scheduledStartTime: string; life: string; boundTo: string | null; deleted: boolean; thumbnail: boolean }

const broadcasts = new Map<string, FakeBroadcast>();
const streams = new Map<string, { id: string }>();
onReset(() => { broadcasts.clear(); streams.clear(); });

export const fakeBroadcasts = (): FakeBroadcast[] => [...broadcasts.values()].map((b) => ({ ...b }));
export const markThumbnail = (videoId: string): void => { const b = broadcasts.get(videoId); if (b) b.thumbnail = true; };

const notFound = (what: string) => reply(404, { error: { code: 404, message: `${what} not found.`, errors: [{ reason: 'liveBroadcastNotFound' }] } });
const streamItem = (id: string) => ({ id, cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2', streamName: `stub-key-${id}` } } });
const item = (b: FakeBroadcast) => ({ id: b.id, snippet: { title: b.title, description: b.description, scheduledStartTime: b.scheduledStartTime }, status: { privacyStatus: b.privacy, lifeCycleStatus: b.life } });

function fromBody(req: Req, b: FakeBroadcast): void {
  const sn = asRecord(req.json.snippet);
  const st = asRecord(req.json.status);
  b.title = asString(sn.title) || b.title;
  b.description = asString(sn.description);
  b.scheduledStartTime = asString(sn.scheduledStartTime) || b.scheduledStartTime;
  b.privacy = asString(st.privacyStatus) || b.privacy;
}

function liveStreams(req: Req): Response {
  if (req.method === 'GET') {
    const id = req.url.searchParams.get('id') ?? '';
    return reply(200, { items: streams.has(id) ? [streamItem(id)] : [] });
  }
  const id = `stubstream${nextNumber()}`;
  streams.set(id, { id });
  return reply(200, streamItem(id));
}

function liveBroadcasts(req: Req): Response {
  const qid = req.url.searchParams.get('id') ?? '';
  if (req.method === 'POST') {
    const b: FakeBroadcast = { id: `stubbc${String(nextNumber()).padStart(6, '0')}`, title: '', description: '', privacy: 'private', scheduledStartTime: '', life: 'created', boundTo: null, deleted: false, thumbnail: false };
    fromBody(req, b);
    broadcasts.set(b.id, b);
    return reply(200, item(b));
  }
  if (req.method === 'PUT') {
    const b = broadcasts.get(asString(req.json.id));
    if (!b || b.deleted) return notFound('Broadcast');
    fromBody(req, b);
    return reply(200, item(b));
  }
  if (req.method === 'DELETE') {
    const b = broadcasts.get(qid);
    if (!b || b.deleted) return notFound('Broadcast');
    b.deleted = true;
    return reply(204);
  }
  const b = broadcasts.get(qid);
  return reply(200, { items: b && !b.deleted ? [item(b)] : [] });
}

/** Answers /youtube/v3/liveStreams and /youtube/v3/liveBroadcasts[/bind|/transition]; null for any other path. */
export function youtubeLive(req: Req): Response | null {
  const p = req.path;
  if (p === '/youtube/v3/liveStreams') return liveStreams(req);
  if (p === '/youtube/v3/liveBroadcasts') return liveBroadcasts(req);
  const b = broadcasts.get(req.url.searchParams.get('id') ?? '');
  if (p === '/youtube/v3/liveBroadcasts/bind' && req.method === 'POST') {
    if (!b || b.deleted) return notFound('Broadcast');
    b.boundTo = req.url.searchParams.get('streamId');
    b.life = 'ready';
    return reply(200, { id: b.id, contentDetails: { boundStreamId: b.boundTo } });
  }
  if (p === '/youtube/v3/liveBroadcasts/transition' && req.method === 'POST') {
    if (!b || b.deleted) return notFound('Broadcast');
    b.life = req.url.searchParams.get('broadcastStatus') ?? b.life;
    return reply(200, item(b));
  }
  return null;
}
