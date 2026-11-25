'use client';

import { useSyncExternalStore } from 'react';
import { recordingOrchestrator, type PerStreamProgress } from './RecordingOrchestrator';
import { NO_UPLOAD, sameUploadDisplay, smoothSpeed, summarizeUploads, type UploadSummary } from './uploadProgress';

/**
 * This person's own upload, kept after the take settles. The orchestrator
 * drops a take once it settles without telling anyone, so a screen that opens
 * later (the end screen, the People panel) would otherwise read "nothing" and
 * never show "Safe to close". Listeners only hear about changes that read
 * differently on screen, not every uploaded chunk.
 */

let summary: UploadSummary = NO_UPLOAD;
let speed = 0;
const listeners = new Set<() => void>();
let attached = false;

function apply(entries: PerStreamProgress[]): void {
  const raw = entries.reduce((n, e) => n + (e.status === 'uploading' ? e.speed : 0), 0);
  speed = entries.length === 0 ? 0 : smoothSpeed(speed, raw);
  const next = summarizeUploads(entries, speed);
  if (sameUploadDisplay(summary, next)) return;
  summary = next;
  listeners.forEach((l) => l());
}

function attach(): void {
  if (attached || typeof window === 'undefined') return;
  attached = true;
  apply(recordingOrchestrator.getActiveStreams());
  recordingOrchestrator.onProgress(apply);
}

export const uploadProgressStore = {
  get(): UploadSummary {
    attach();
    return summary;
  },
  subscribe(listener: () => void): () => void {
    attach();
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

const serverSnapshot = (): UploadSummary => NO_UPLOAD;

export function useMyUpload(): UploadSummary {
  return useSyncExternalStore(uploadProgressStore.subscribe, uploadProgressStore.get, serverSnapshot);
}
