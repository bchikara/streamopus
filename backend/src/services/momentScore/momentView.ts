import { createHash } from 'node:crypto';
import { labelMoment, type LabelWord, type MomentLabel } from '../../utils/momentLabels';
import { MOMENT_PROMPT_VERSION, type MomentCandidate } from './momentAi';

/**
 * Pure parts of moment scoring: which words a candidate holds, the cache key
 * of an AI score (take words + cut + prompt version), and what the review
 * shows for each candidate: the AI read when its key still matches, else the
 * transcript-only label with the detector's own score.
 */

export interface MomentClip {
  id: string;
  startSec: number;
  endSec: number;
  /** The detector's score, kept as the ranking without AI. */
  score: number;
  transcript: string;
  reasons?: string[];
  av?: Partial<Record<string, number>>;
  moment?: { label: string; score: number; reason: string; hook: string; key: string };
}

export interface MomentView {
  label: MomentLabel | null;
  score: number;
  reason: string;
  /** AI only: a suggested hook title. */
  hook?: string;
  /** 'ai' from the language model; 'transcript' from the words alone, never shown as AI. */
  source: 'ai' | 'transcript';
}

const EPS = 0.01;

/** The words inside [startSec, endSec], in order. */
export function wordsIn(words: ReadonlyArray<LabelWord>, startSec: number, endSec: number): LabelWord[] {
  return words.filter((w) => w.start >= startSec - EPS && w.end <= endSec + EPS);
}

/** Changes when the prompt, the cut or any word (or who said it) inside the cut changes. */
export function momentKey(startSec: number, endSec: number, words: ReadonlyArray<LabelWord>, fallbackText: string): string {
  const body = words.length ? words.map((w) => `${w.speaker ?? ''}:${w.text}`).join(' ') : fallbackText;
  return createHash('sha256').update(`${MOMENT_PROMPT_VERSION}|${startSec.toFixed(3)}|${endSec.toFixed(3)}|${body}`).digest('hex').slice(0, 24);
}

export function viewOf(clip: MomentClip, words: ReadonlyArray<LabelWord>, key: string): MomentView {
  const ai = clip.moment;
  if (ai && ai.key === key) {
    return { label: ai.label as MomentLabel, score: ai.score, reason: ai.reason, hook: ai.hook || undefined, source: 'ai' };
  }
  const h = labelMoment({ words, text: clip.transcript, av: clip.av });
  return { label: h?.label ?? null, score: clip.score, reason: h?.reason ?? '', source: 'transcript' };
}

/** What the model is given for one candidate: words, length and what the detector noticed. Never its times. */
export function candidateOf(alias: string, clip: MomentClip, words: ReadonlyArray<LabelWord>): MomentCandidate {
  const text = words.length ? words.map((w) => w.text.trim()).join(' ') : clip.transcript;
  const h = labelMoment({ words, text: clip.transcript, av: clip.av });
  const hints = [...(clip.reasons ?? []).slice(0, 3), ...(h ? [h.reason.toLowerCase()] : [])];
  return { id: alias, text, durationSec: clip.endSec - clip.startSec, hints };
}
