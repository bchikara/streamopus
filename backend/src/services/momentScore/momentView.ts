import { createHash } from 'node:crypto';
import { labelMoment, type LabelWord, type MomentLabel } from '../../utils/momentLabels';
import { MOMENT_PROMPT_VERSION, type MomentCandidate } from './momentAi';
import { DEFAULT_WEIGHTS, scoreClip, type ScoreSignals, type ScoreWeights } from '../../utils/clipScoreModel';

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
  /** The detector's signals (Clip.signals): the clip score is worked out from them. Absent on hand-made clips. */
  signals?: ScoreSignals;
  moment?: { label: string; score: number; reason: string; hook: string; key: string };
  /** The take's strongest chat peak this clip holds (services/chatPeaks.ts), worked out on read. */
  chat?: ChatPeakView;
}

/** A chat peak as the review shows it: "chat spiked here", seconds on the take's clock. */
export interface ChatPeakView { atSec: number; ratio: number; count: number }

export interface MomentView {
  label: MomentLabel | null;
  /**
   * The clip score, 0-100, calibrated (utils/clipScoreModel): the detector's
   * signals weighted by the workspace's learned weights, with the AI read as
   * one more signal when it is current. Hand-made clips keep their stored
   * score, or the AI read's when there is a current one.
   */
  score: number;
  /** The signals that lifted the score most, as chip text ("strong opening", "back-and-forth"). */
  why: string[];
  reason: string;
  /** AI only: a suggested hook title. */
  hook?: string;
  /** 'ai' from the language model; 'transcript' from the words alone, never shown as AI. */
  source: 'ai' | 'transcript';
  /** The stream chat ran far above its usual rate during (or just after) this clip. */
  chat?: ChatPeakView;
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

export function viewOf(clip: MomentClip, words: ReadonlyArray<LabelWord>, key: string, weights: ScoreWeights = DEFAULT_WEIGHTS): MomentView {
  const ai = clip.moment && clip.moment.key === key ? clip.moment : undefined;
  // Without the detector's signals (a hand-made or directed clip) the AI read, when current, is the only judgement of it.
  // The chat peak is one more signal of the clip score (utils/clipScoreModel.ts `chat`).
  const signals = clip.signals && clip.chat ? { ...clip.signals, chatPeak: clip.chat.ratio } : clip.signals;
  const scored = signals ? scoreClip(signals, weights, ai?.score) : { score: ai?.score ?? clip.score, why: clip.reasons?.slice(0, 3) ?? [] };
  const chat = clip.chat ? { chat: clip.chat } : {};
  if (ai) {
    return { label: ai.label as MomentLabel, score: scored.score, why: scored.why, reason: ai.reason, hook: ai.hook || undefined, source: 'ai', ...chat };
  }
  const h = labelMoment({ words, text: clip.transcript, av: clip.av });
  return { label: h?.label ?? null, score: scored.score, why: scored.why, reason: h?.reason ?? '', source: 'transcript', ...chat };
}

/** What the model is given for one candidate: words, length and what the detector noticed. Never its times. */
export function candidateOf(alias: string, clip: MomentClip, words: ReadonlyArray<LabelWord>): MomentCandidate {
  const text = words.length ? words.map((w) => w.text.trim()).join(' ') : clip.transcript;
  const h = labelMoment({ words, text: clip.transcript, av: clip.av });
  const hints = [...(clip.reasons ?? []).slice(0, 3), ...(h ? [h.reason.toLowerCase()] : [])];
  return { id: alias, text, durationSec: clip.endSec - clip.startSec, hints };
}
