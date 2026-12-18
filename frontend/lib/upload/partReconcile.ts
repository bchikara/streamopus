/**
 * Before a recovered segment uploads again (lib/recording/segmentUploads.ts
 * resumeSegmentUpload), ask the server which parts it holds and send only the
 * rest. The server's list is R2's own (backend r2Service getUploadStatus adopts
 * parts that landed but were never reported, the tab closed between the PUT
 * and its report), so a part already on the server is never sent again, and a
 * segment the server finished needs no part at all. Pure.
 *
 * Parts count only as a run from 1 with the right sizes: every part but the
 * last is exactly `partSize`, the last ends at the segment's recorded bytes.
 * Anything after a hole, or of the wrong size, is sent again under its own
 * number (the same bytes, so R2 simply keeps the newer copy).
 */

export interface ServerParts { status: string; parts: Array<{ partNumber: number; size: number }> }

/** How many leading parts the server holds, and whether the segment is already finished there. */
export function serverPartsDone(server: ServerParts, partSize: number, bytes: number): { done: boolean; partsDone: number } {
  const total = Math.max(1, Math.ceil(bytes / partSize));
  if (server.status === 'completed') return { done: true, partsDone: total };
  const size = new Map(server.parts.map((p) => [p.partNumber, p.size]));
  let n = 0;
  for (;;) {
    const got = size.get(n + 1);
    if (got === undefined) break;
    const start = n * partSize;
    const full = got === partSize && start + partSize <= bytes;
    const last = got > 0 && start + got === bytes;
    if (!full && !last) break;
    n++;
    if (last) break;
  }
  return { done: false, partsDone: n };
}
