'use client';

import { useCallback } from 'react';
import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { logger } from '@/lib/logger';
import { countdownSetting } from '@/lib/studio/countdownSetting';
import { useRecording } from '@/contexts/RecordingContext';
import { defaultsFor, isAnswers, type Answers, type Company, type Making } from './defaults';
import type { OnboardingState } from './checklist';

/** First-run state from REST /api/onboarding (answers, checklist, facts). */

export const ONBOARDING_CHANGED = 'cue:onboarding-changed';

export interface OnboardingPatch { making?: Making; company?: Company; skip?: true; dismissChecklist?: true; showChecklist?: true }

function pick(body: Record<string, unknown>): OnboardingState | undefined {
  const o = body.onboarding as OnboardingState | undefined;
  if (!o || typeof o !== 'object' || !o.facts) return undefined;
  return { ...o, answers: isAnswers(o.answers) ? o.answers : null };
}

export function useOnboarding() {
  return useApiData<OnboardingState>('onboarding', () => getData('/api/onboarding', pick), { events: [ONBOARDING_CHANGED] });
}

/** Saves a change; null when it did not save. Every open list reloads. */
export async function saveOnboarding(patch: OnboardingPatch): Promise<OnboardingState | null> {
  try {
    const r = (await api.patch('/api/onboarding', patch)) as unknown as Record<string, unknown>;
    const state = r.success === false ? undefined : pick(r);
    if (!state) return null;
    window.dispatchEvent(new Event(ONBOARDING_CHANGED));
    return state;
  } catch (err) {
    logger.warn('[onboarding] not saved', { err: String(err) });
    return null;
  }
}

/** Puts the answers' countdown and camera quality in place on this computer. */
export function useApplyDefaults(): (a: Answers) => void {
  const { updateQualitySettings } = useRecording();
  return useCallback((a: Answers) => {
    const d = defaultsFor(a);
    countdownSetting.set(d.countdownSec);
    updateQualitySettings({ videoQuality: d.videoQuality });
  }, [updateQualitySettings]);
}
