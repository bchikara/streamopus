/**
 * RecordingUploadWorker
 *
 * Thin TypeScript wrapper around /recording.worker.js.
 * Spawns a dedicated Web Worker per recording stream so uploads continue
 * even when the user backgrounds the tab (workers are never throttled).
 */

export interface UploadMetadata {
  participantId: string;
  streamType: 'camera' | 'screen' | 'audio';
  recordingId: string;
  projectId: string;
  sessionId: string;
  /** Position of this segment within the take for its stream (0-based). */
  segmentIndex: number;
  /** Where the segment starts, in ms from the start of the take. */
  segmentStartMs: number;
}

/**
 * Origin the recording pipeline talks to. Shared by the upload worker and the
 * take-complete call so both always reach the same backend.
 */
export function recordingApiOrigin(): string {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const protocol = typeof window !== 'undefined' ? window.location.protocol : 'http:';
  return `${protocol}//${hostname}:8000`;
}

export interface UploadProgressEvent {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  speed: number; // bytes/sec
}

export interface UploadCompleteEvent {
  key: string;
  uploadId: string;
  recordingId: string;
  participantId: string;
  streamType: string;
}

type ProgressCallback = (progress: UploadProgressEvent) => void;
type CompleteCallback = (result: UploadCompleteEvent) => void;
type ErrorCallback = (error: Error) => void;

export class RecordingUploadWorker {
  private worker: Worker;
  private onProgress?: ProgressCallback;
  private onComplete?: CompleteCallback;
  private onError?: ErrorCallback;

  constructor(options: {
    onProgress?: ProgressCallback;
    onComplete?: CompleteCallback;
    onError?: ErrorCallback;
  }) {
    this.onProgress = options.onProgress;
    this.onComplete = options.onComplete;
    this.onError = options.onError;

    this.worker = new Worker('/recording.worker.js');
    this.worker.onmessage = this.handleMessage.bind(this);
    this.worker.onerror = (e) => {
      this.onError?.(new Error(e.message));
    };
  }

  private handleMessage(event: MessageEvent): void {
    const { type, payload } = event.data;
    switch (type) {
      case 'PROGRESS':
        this.onProgress?.(payload);
        break;
      case 'COMPLETE':
        this.onComplete?.(payload);
        this.terminate();
        break;
      case 'ERROR':
        this.onError?.(new Error(payload.message));
        this.terminate();
        break;
    }
  }

  upload(blob: Blob, metadata: UploadMetadata): void {
    const apiOrigin = recordingApiOrigin();

    // No token passed — the worker uses credentials:'include' so the HTTP-only
    // accessToken cookie is sent automatically, keeping the token out of JS memory.
    this.worker.postMessage({
      type: 'UPLOAD',
      payload: { blob, metadata, apiOrigin },
    });
  }

  abort(): void {
    this.worker.postMessage({ type: 'ABORT' });
  }

  terminate(): void {
    this.worker.terminate();
  }
}
