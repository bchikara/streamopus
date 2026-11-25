'use client';

import { segmentKey, takeJournal, type JournalSegment } from './takeJournal';
import { SEGMENT_PART_BYTES, StreamingSegmentUpload, type SegmentStore } from '@/lib/upload/streamingSegment';
import { segmentTransport } from '@/lib/upload/segmentTransport';
import type { UploadLink } from '@/lib/upload/uploadLink';
import { logger } from '@/lib/logger';
import type { SegmentInfo } from './LocalRecorder';
import type { StreamType } from '@/types/recording';
import type { OrchestratorStartOptions } from './RecordingOrchestrator';

/**
 * Wires one recorded segment to its streaming upload (lib/upload/streamingSegment.ts):
 * the crash journal as its byte store, the backend multipart routes as its
 * transport, and the shared upload link. Used by lib/recording/TakeRun.ts.
 */

export interface SegmentContext {
  take: OrchestratorStartOptions;
  streamType: StreamType;
  link: UploadLink;
  /** Browser storage is nearly full: keep new chunks in memory instead of the journal. */
  storageFull: () => boolean;
  onChange: () => void;
}

/** The journal as a segment's byte store. Opening the record is awaited before the first chunk is written. */
function journalStore(key: string, record: JournalSegment | null, storageFull: () => boolean): SegmentStore {
  const opened = record ? takeJournal.openSegment(record) : Promise.resolve();
  return {
    async put(chunk, data) {
      if (storageFull()) return false;
      await opened;
      return takeJournal.appendChunk(key, chunk.seq, data, chunk.offset);
    },
    read: (fromSeq, toSeq) => takeJournal.readChunks(key, fromSeq, toSeq),
    release: (uptoSeq) => takeJournal.releaseChunks(key, uptoSeq),
    saveProgress: ({ uploadId, partSize, partsDone, bytes }) => takeJournal.saveProgress(key, { uploadId, partSize, partsDone, bytes }),
  };
}

function uploadFor(ctx: SegmentContext, info: SegmentInfo, store: SegmentStore, resume?: ConstructorParameters<typeof StreamingSegmentUpload>[0]['resume']): StreamingSegmentUpload {
  const t = ctx.take;
  const transport = segmentTransport({
    participantId: t.participantId, streamType: ctx.streamType, recordingId: t.recordingId, projectId: t.projectId, sessionId: t.sessionId,
    segmentIndex: info.index, segmentStartMs: info.startOffsetMs, mimeType: info.mimeType,
  });
  return new StreamingSegmentUpload({
    store, transport, link: ctx.link, resume, onChange: ctx.onChange,
    onLog: (event, detail) => logger.warn(`[SegmentUpload] ${event}`, { stream: ctx.streamType, index: info.index, take: t.recordingId, ...detail }),
  });
}

/** A segment the recorder just opened: journaled and uploaded while it records. */
export function openSegmentUpload(ctx: SegmentContext, info: SegmentInfo): { upload: StreamingSegmentUpload; journalKey: string } {
  const t = ctx.take;
  const key = segmentKey(t.recordingId, t.participantId, ctx.streamType, info.index);
  const now = Date.now();
  const record: JournalSegment = {
    key, takeId: t.recordingId, participantId: t.participantId, projectId: t.projectId, sessionId: t.sessionId, title: t.title,
    stream: ctx.streamType, index: info.index, startOffsetMs: info.startOffsetMs, mimeType: info.mimeType,
    startedAt: now, lastChunkAt: now, uploaded: false, bytes: 0,
  };
  return { upload: uploadFor(ctx, info, journalStore(key, record, ctx.storageFull)), journalKey: key };
}

/** A segment an earlier run of this take left in the journal: continue its upload from the first part the server lacks. */
export async function resumeSegmentUpload(ctx: SegmentContext, seg: JournalSegment): Promise<StreamingSegmentUpload> {
  const chunks = await takeJournal.chunkRefs(seg.key);
  const upload = uploadFor(ctx, { index: seg.index, startOffsetMs: seg.startOffsetMs, mimeType: seg.mimeType }, journalStore(seg.key, null, ctx.storageFull), {
    uploadId: seg.uploadId ?? null,
    partsDone: seg.partsDone ?? 0,
    partSize: seg.partSize ?? SEGMENT_PART_BYTES,
    chunks,
    bytes: seg.bytes ?? 0,
  });
  upload.end();
  return upload;
}
