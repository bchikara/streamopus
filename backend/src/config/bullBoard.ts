import { createBullBoard } from '@bull-board/api';
import { BullAdapter } from '@bull-board/api/bullAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { chunkUploadQueue } from '../queues/chunkUploadQueue';
import { finalizeRecordingQueue } from '../queues/finalizeRecordingQueue';
import { recordingProcessingQueue } from '../queues/recordingProcessingQueue';

export const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

createBullBoard({
  queues: [
    new BullAdapter(chunkUploadQueue),
    new BullAdapter(finalizeRecordingQueue),
    new BullAdapter(recordingProcessingQueue),
  ],
  serverAdapter,
});
