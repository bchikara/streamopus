import { YT_UPLOAD, youtubeFailure } from './youtubeApi';
import { asRecord, asString, jsonOf, SocialError, type Http, type ReadRange } from './types';

/**
 * YouTube's resumable upload (developers.google.com/youtube/v3/guides/using_resumable_upload_protocol):
 * 1. POST the video's details to /upload/youtube/v3/videos?uploadType=resumable;
 *    the Location header is the session address (kept on the post, sealed).
 * 2. PUT the file in chunks with Content-Range "bytes a-b/total". YouTube
 *    answers 308 with "Range: bytes=0-n" for what it holds, then 200/201
 *    with the video when the last byte is in.
 * 3. After a break, PUT an empty body with "Content-Range: bytes * /total"
 *    (no space): 308 says where to go on from, 200/201 says it is done, 404
 *    or 410 says the session is gone and the upload starts over.
 * Chunks are a multiple of 256 KiB and read from storage one at a time, so
 * the file never sits in memory or on disk whole.
 */

export const CHUNK_UNIT = 256 * 1024;
export const DEFAULT_CHUNK = 32 * CHUNK_UNIT; // 8 MiB

export interface VideoMeta {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacy: 'private' | 'unlisted' | 'public';
  madeForKids: boolean;
  /** ISO time YouTube makes it public (privacy must be private). */
  publishAt?: string;
  /** Realistic altered or synthetic content (status.containsSyntheticMedia): set for AI-made videos (aiDisclosure.ts). */
  aiGenerated?: boolean;
  /** YouTube's "Includes paid promotion" (paidProductPlacementDetails): set for sponsored videos (paidPartnership.ts). */
  paidPartnership?: boolean;
}

export interface UploadDeps {
  http: Http;
  /** A current access token (refreshed by the caller when needed). */
  token: () => Promise<string>;
  read: ReadRange;
  chunkBytes?: number;
  onProgress?: (sent: number, total: number) => void | Promise<void>;
  /** Asked between chunks: true stops the upload (the post was cancelled). */
  stopped?: () => boolean;
}

export type Offset = { done: true; videoId: string } | { done: false; next: number };

export function insertBody(meta: VideoMeta): Record<string, unknown> {
  const status: Record<string, unknown> = { privacyStatus: meta.privacy, selfDeclaredMadeForKids: meta.madeForKids, embeddable: true };
  if (meta.publishAt) { status.privacyStatus = 'private'; status.publishAt = meta.publishAt; }
  if (meta.aiGenerated) status.containsSyntheticMedia = true;
  const snippet: Record<string, unknown> = { title: meta.title, description: meta.description, categoryId: meta.categoryId };
  if (meta.tags.length) snippet.tags = meta.tags;
  return { snippet, status, ...(meta.paidPartnership ? { paidProductPlacementDetails: { hasPaidProductPlacement: true } } : {}) };
}

/** Step 1: the session address. */
export async function startSession(deps: UploadDeps, meta: VideoMeta, total: number, contentType: string): Promise<string> {
  // A part YouTube is not told about in `part=` is ignored, so the paid promotion part is named when it is sent.
  const url = `${YT_UPLOAD}/videos?uploadType=resumable&part=snippet,status${meta.paidPartnership ? ',paidProductPlacementDetails' : ''}`;
  // The token first, outside the try: a sign-in Cue lost is a reconnect, never "YouTube did not answer".
  const token = await deps.token();
  let res: Response;
  try {
    res = await deps.http(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(total), 'x-upload-content-type': contentType,
      },
      body: JSON.stringify(insertBody(meta)),
    });
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
  const location = res.headers.get('location');
  if (res.status === 200 && location) return location;
  throw youtubeFailure(res.status, await jsonOf(res));
}

/** "bytes=0-1048575" -> 1048576 (the next byte to send); no header: nothing held yet. */
export function nextFromRange(header: string | null): number {
  const m = header ? /bytes=(\d+)-(\d+)/.exec(header) : null;
  return m ? Number(m[2]) + 1 : 0;
}

function finished(body: unknown): string {
  const id = asString(asRecord(body).id);
  if (!id) throw new SocialError('transient', 'YouTube finished the upload without a video id. Cue will check again.');
  return id;
}

async function put(deps: UploadDeps, uri: string, headers: Record<string, string>, body?: Buffer): Promise<Response> {
  const token = await deps.token();
  try {
    return await deps.http(uri, { method: 'PUT', headers: { authorization: `Bearer ${token}`, ...headers }, body: body ? new Uint8Array(body) : undefined });
  } catch {
    throw new SocialError('transient', 'The connection to YouTube dropped. Cue will go on from where it stopped.');
  }
}

/** Step 3: how much of the file YouTube holds. */
export async function queryOffset(deps: UploadDeps, uri: string, total: number): Promise<Offset> {
  const res = await put(deps, uri, { 'content-range': `bytes */${total}`, 'content-length': '0' });
  if (res.status === 308) return { done: false, next: nextFromRange(res.headers.get('range')) };
  if (res.status === 200 || res.status === 201) return { done: true, videoId: finished(await jsonOf(res)) };
  throw youtubeFailure(res.status, await jsonOf(res));
}

/** Step 2 from byte `from`: chunk after chunk until YouTube has it all. Returns the video id. */
export async function sendFrom(deps: UploadDeps, uri: string, total: number, contentType: string, from: number): Promise<string> {
  const size = Math.max(CHUNK_UNIT, Math.floor((deps.chunkBytes ?? DEFAULT_CHUNK) / CHUNK_UNIT) * CHUNK_UNIT);
  let at = from;
  for (let guard = 0; guard < 100_000; guard++) {
    if (deps.stopped?.()) throw new SocialError('fatal', 'The post was cancelled.');
    const end = Math.min(total, at + size) - 1;
    const chunk = await deps.read(at, end);
    const res = await put(deps, uri, { 'content-type': contentType, 'content-length': String(chunk.length), 'content-range': `bytes ${at}-${end}/${total}` }, chunk);
    if (res.status === 200 || res.status === 201) { await deps.onProgress?.(total, total); return finished(await jsonOf(res)); }
    if (res.status !== 308) throw youtubeFailure(res.status, await jsonOf(res));
    // YouTube may keep less than was sent; go on from what it says it holds.
    at = nextFromRange(res.headers.get('range'));
    await deps.onProgress?.(at, total);
  }
  throw new SocialError('transient', 'The upload did not finish. Cue will try again.');
}

/**
 * The whole upload: a saved session is asked where it got to and continued;
 * without one (or once it has expired) a new session starts. `saveSession`
 * keeps the address so a later attempt can go on from it.
 */
export async function resumableUpload(
  deps: UploadDeps, x: { meta: VideoMeta; total: number; contentType: string; session?: string; saveSession: (uri: string | null) => Promise<void> },
): Promise<string> {
  if (x.session) {
    try {
      const at = await queryOffset(deps, x.session, x.total);
      if (at.done) return at.videoId;
      return await sendFrom(deps, x.session, x.total, x.contentType, at.next);
    } catch (error) {
      if (!(error instanceof SocialError) || error.kind !== 'expired') throw error;
      await x.saveSession(null);
    }
  }
  const uri = await startSession(deps, x.meta, x.total, x.contentType);
  await x.saveSession(uri);
  return sendFrom(deps, uri, x.total, x.contentType, 0);
}
