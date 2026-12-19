import { ensureOk, isRecord, num, readJson, str } from './shared';
import { ProviderError, type AvatarJobState, type AvatarProvider, type Fetcher, type StockAvatar } from './types';

/**
 * AI avatar providers (services/aiAvatar/). `tavus` is the hosted option
 * (tavus.io, REST over fetch, `x-api-key`): a "replica" is trained from a
 * clip of the person (their face and their own voice), a video is made from a
 * script (spoken in the replica's voice) or from an audio link (Cue's AI
 * voice, lip-synced), polled until ready, downloaded, then deleted on their
 * side so the file is not left there. Stock replicas are Tavus's own
 * presenters. Never run against the real API from here (no key); checked
 * with a stubbed fetch (__checks__/ai-avatar.check.ts). Endpoint and field
 * names from Tavus's API reference (docs.tavus.io), marked OWNER-CONFIRM in
 * docs/AI_AVATARS.md until a real key has been tried.
 */

export const TAVUS_BASE = 'https://tavusapi.com/v2';

export interface AvatarDeps {
  fetch: Fetcher;
  /** Writes a download to disk. */
  saveBody: (res: Response, outPath: string) => Promise<void>;
}

/** "45/100" or 45 -> 0.45. */
function progressOf(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v.split('/')[0]) : num(v);
  return n !== undefined && Number.isFinite(n) ? Math.max(0, Math.min(1, n / 100)) : undefined;
}

function need(body: unknown, field: string): string {
  const v = isRecord(body) ? str(body[field]) : undefined;
  if (!v) throw new ProviderError('tavus', undefined, `no ${field} in the answer`);
  return v;
}

export function replicaState(body: unknown): AvatarJobState {
  const b = isRecord(body) ? body : {};
  const status = str(b.status);
  if (status === 'completed' || status === 'ready') return { state: 'ready' };
  if (status === 'error' || status === 'failed') return { state: 'failed', message: str(b.error_message) || str(b.status_details) || 'Tavus could not train this avatar' };
  return { state: 'pending', ...(progressOf(b.training_progress) !== undefined ? { progress: progressOf(b.training_progress) } : {}) };
}

export function videoState(body: unknown): AvatarJobState {
  const b = isRecord(body) ? body : {};
  const status = str(b.status);
  if (status === 'ready') {
    const url = str(b.download_url);
    return url ? { state: 'ready', downloadUrl: url } : { state: 'pending', progress: 0.99 };
  }
  if (status === 'error' || status === 'deleted') return { state: 'failed', message: str(b.status_details) || str(b.error_message) || `Tavus says the video is ${status}` };
  return { state: 'pending', ...(progressOf(b.generation_progress) !== undefined ? { progress: progressOf(b.generation_progress) } : {}) };
}

function stockOf(body: unknown): StockAvatar[] {
  const rows = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  return rows.flatMap((r): StockAvatar[] => {
    if (!isRecord(r)) return [];
    const id = str(r.replica_id);
    if (!id) return [];
    const image = str(r.thumbnail_image_url);
    const video = str(r.thumbnail_video_url);
    return [{ id, name: str(r.replica_name) || 'Presenter', ...(image ? { previewImageUrl: image } : {}), ...(video ? { previewVideoUrl: video } : {}) }];
  });
}

/** A delete that finds nothing is done: the thing is gone either way. */
async function removed(res: Response): Promise<void> {
  if (res.status === 404) return;
  await ensureOk('tavus', res);
}

export function tavusAvatars(apiKey: string, deps: AvatarDeps, base = TAVUS_BASE): AvatarProvider {
  const headers = { 'x-api-key': apiKey };
  const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };
  const call = (path: string, init: RequestInit = {}) => deps.fetch(`${base}${path}`, { ...init, headers: init.body ? jsonHeaders : headers });
  return {
    id: 'tavus', label: 'Tavus', ownVoices: true,
    async stockAvatars() {
      return stockOf(await readJson('tavus', await call('/replicas?replica_type=system&limit=100')));
    },
    async trainAvatar(req) {
      const body = await readJson('tavus', await call('/replicas', { method: 'POST', body: JSON.stringify({ train_video_url: req.trainingVideoUrl, replica_name: req.name.slice(0, 60) }) }));
      return { providerAvatarId: need(body, 'replica_id') };
    },
    async avatarStatus(id) {
      return replicaState(await readJson('tavus', await call(`/replicas/${encodeURIComponent(id)}`)));
    },
    async deleteAvatar(id) {
      // hard=true: the training files and the model go, not only the listing.
      await removed(await call(`/replicas/${encodeURIComponent(id)}?hard=true`, { method: 'DELETE' }));
    },
    async renderVideo(req) {
      if (!req.script && !req.audioUrl) throw new ProviderError('tavus', undefined, 'nothing to say');
      const payload = { replica_id: req.avatarId, video_name: req.name.slice(0, 100), ...(req.audioUrl ? { audio_url: req.audioUrl } : { script: req.script }) };
      const body = await readJson('tavus', await call('/videos', { method: 'POST', body: JSON.stringify(payload) }));
      return { providerVideoId: need(body, 'video_id') };
    },
    async videoStatus(id) {
      return videoState(await readJson('tavus', await call(`/videos/${encodeURIComponent(id)}`)));
    },
    async downloadVideo(url, outPath) {
      if (!/^https:\/\//i.test(url)) throw new ProviderError('tavus', undefined, 'the download link is not https');
      // A plain GET: the link is pre-signed by the provider, so the key is never sent to another host.
      await deps.saveBody(await ensureOk('tavus', await deps.fetch(url)), outPath);
    },
    async deleteVideo(id) {
      await removed(await call(`/videos/${encodeURIComponent(id)}?hard=true`, { method: 'DELETE' }));
    },
  };
}
