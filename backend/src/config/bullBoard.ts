import { createBullBoard } from '@bull-board/api';
import { BullAdapter } from '@bull-board/api/bullAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { chunkUploadQueue } from '../queues/chunkUploadQueue';
import { finalizeRecordingQueue } from '../queues/finalizeRecordingQueue';
import { recordingProcessingQueue } from '../queues/recordingProcessingQueue';

// Create Express adapter for Bull Board
export const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

// Create Bull Board with all queues
createBullBoard({
  queues: [
    new BullAdapter(chunkUploadQueue),
    new BullAdapter(finalizeRecordingQueue),
    new BullAdapter(recordingProcessingQueue),
  ],
  serverAdapter: serverAdapter,
});

console.log('✅ Bull Board configured at /admin/queues');
