import { multipartRest } from './multipartApi';
import { HttpFailure } from './retry';
import type { SegmentTransport } from './streamingSegment';

/**
 * The network side of a streamed take segment (lib/upload/streamingSegment):
 * backend /api/uploads/multipart, with each part PUT straight to its presigned
 * R2 address. The segment's size is not known when its upload starts, so the
 * part count is declared at finalize (take segments only, backend
 * controllers/multipartController.ts).
 */

export interface SegmentMeta {
  participantId: string;
  streamType: 'camera' | 'screen' | 'screen2' | 'screen3' | 'audio' | 'wav' | 'phone' | 'music';
  recordingId: string;
  projectId: string;
  sessionId: string;
  segmentIndex: number;
  /** Where the segment starts, ms from the start of the take. */
  segmentStartMs: number;
  mimeType: string;
}

function fileFor(meta: SegmentMeta): { fileName: string; fileType: 'audio' | 'video' } {
  const mime = meta.mimeType || 'video/webm';
  const fileType = mime.startsWith('audio/') ? 'audio' : 'video';
  // Safari records MP4, everything else WebM; the extension becomes the R2 key's.
  const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') ? (fileType === 'audio' ? 'm4a' : 'mp4') : 'webm';
  return { fileName: `${meta.participantId}_${meta.streamType}_${meta.recordingId}_s${meta.segmentIndex}.${ext}`, fileType };
}

export function segmentTransport(meta: SegmentMeta): SegmentTransport {
  const base = (uploadId: string) => `/${encodeURIComponent(uploadId)}`;
  return {
    async initiate() {
      const { fileName, fileType } = fileFor(meta);
      const r = await multipartRest<{ success?: boolean; uploadId?: string; message?: string }>('', 'POST', {
        projectId: meta.projectId,
        sessionId: meta.sessionId || null,
        recordingClientId: meta.recordingId,
        streamType: meta.streamType,
        segmentIndex: meta.segmentIndex,
        segmentStartMs: Math.max(0, Math.round(meta.segmentStartMs)),
        fileName,
        // Unknown until the segment ends: declared at finalize.
        fileSize: 0,
        totalParts: 1,
        fileType,
        mimeType: meta.mimeType || 'video/webm',
      });
      if (!r.uploadId) throw new HttpFailure(r.message || 'Could not start the upload', 400);
      return r.uploadId;
    },
    async putPart(uploadId, partNumber, data) {
      const { url } = await multipartRest<{ url: string }>(`${base(uploadId)}/part-url`, 'POST', { partNumber });
      const res = await fetch(url, { method: 'PUT', body: data });
      if (!res.ok) throw new HttpFailure(`Part upload failed (${res.status})`, res.status);
      const etag = res.headers.get('ETag');
      if (!etag) throw new HttpFailure('No ETag in response (is ETag exposed by the bucket CORS rule?)', 400);
      await multipartRest(`${base(uploadId)}/parts`, 'POST', { partNumber, ETag: etag.replace(/"/g, ''), size: data.size });
    },
    async finalize(uploadId, totalParts) {
      const r = await multipartRest<{ success?: boolean; message?: string }>(`${base(uploadId)}/finalize`, 'POST', { totalParts });
      if (!r.success) throw new HttpFailure(r.message || 'Could not finish the upload', 400);
    },
  };
}
