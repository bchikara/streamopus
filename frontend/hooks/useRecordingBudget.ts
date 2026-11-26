'use client';

import { useEffect, useState } from 'react';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { lastUploadRate } from '@/lib/recording/uploadRate';
import {
  audioBitrate, budgetFor, capsOf, codecOfMime, fps60Fits, pickVideoMime, planBlocksFps, planBlocksQuality, qualityName, WAV_BPS,
  type Budget, type FrameRate, type PlanCaps, type PlanRow, type VideoQuality,
} from '@/lib/recording/qualityBudget';
import type { CameraLimits } from '@/lib/media/capabilities';
import { qualityFits } from '@/lib/media/capabilities';

/**
 * Everything Settings needs to say about a recording setting before the
 * take: which sizes and rates the camera and plan allow (and why not), how
 * big it gets, and whether this browser's storage and last measured upload
 * keep up. Plan caps only grey anything out when the server enforces limits
 * (USAGE_ENFORCE); in development nothing is refused.
 */

interface UsageBody { usage: { plan: PlanRow; enforced: boolean }; plans: PlanRow[] }

function useFreeBytes(): number | null {
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage?.estimate) return;
    let live = true;
    storage.estimate().then((e) => {
      if (live && e.quota) setFree(Math.max(0, e.quota - (e.usage ?? 0)));
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return free;
}

function videoCodec() {
  return codecOfMime(typeof MediaRecorder === 'undefined' ? 'video/webm;codecs=vp9' : pickVideoMime((t) => MediaRecorder.isTypeSupported(t)));
}

export interface RecordingBudget {
  caps: PlanCaps | null;
  /** Why a size is not open (camera first, then plan), or null. */
  offQuality: (q: VideoQuality) => string | null;
  offFps: (fps: FrameRate) => string | null;
  budget: Budget;
}

export function useRecordingBudget(input: { quality: VideoQuality; fps: FrameRate; audioQuality: string; limits: CameraLimits | null; enabled?: boolean }): RecordingBudget {
  const q = useApiData<UsageBody>(input.enabled === false ? null : 'usage:recording-caps', () => getData('/api/usage', (b) => {
    const u = b.usage as UsageBody['usage'] | undefined;
    return u?.plan && Array.isArray(b.plans) ? { usage: u, plans: b.plans as PlanRow[] } : undefined;
  }), { refreshOnReconnect: false });
  const plans = q.data?.plans ?? [];
  const caps = capsOf(q.data?.usage.plan, Boolean(q.data?.usage.enforced));
  const freeBytes = useFreeBytes();
  const [uploadRate, setUploadRate] = useState<number | null>(null);
  useEffect(() => { setUploadRate(lastUploadRate()); }, []);
  const { limits } = input;

  const offQuality = (v: VideoQuality) => (qualityFits(v, limits) ? planBlocksQuality(v, caps, plans) : `This camera tops out at ${qualityName(limits!.top)}`);
  const offFps = (fps: FrameRate) => {
    if (fps === 30) return null;
    if (!fps60Fits(limits)) return limits?.maxFps ? `This camera tops out at ${limits.maxFps} fps` : 'Turn on your camera to check 60 fps';
    return planBlocksFps(fps, caps, plans);
  };
  const audioBps = audioBitrate(input.audioQuality) + (input.audioQuality === 'wav' ? WAV_BPS : 0);
  const budget = budgetFor({ setting: { quality: input.quality, fps: input.fps }, audioBps, codec: videoCodec(), freeBytes, uploadBytesPerSec: uploadRate });
  return { caps, offQuality, offFps, budget };
}
