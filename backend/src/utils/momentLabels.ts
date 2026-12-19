/**
 * What kind of moment a clip candidate is (insight, laugh, debate...), told
 * from the transcript alone, with no language model. Cheap enough to run on
 * every read, so every candidate can carry a label before AI scoring is set
 * up. Labels from here are shown as "from the transcript", never as AI.
 *
 * The AI pass (services/momentScore/momentAi.ts) uses the same label set, so
 * the filter in the review works the same with or without a key.
 */

export const MOMENT_LABELS = ['insight', 'laugh', 'debate', 'story', 'hot-take', 'advice', 'qa'] as const;
export type MomentLabel = typeof MOMENT_LABELS[number];

export const isMomentLabel = (v: unknown): v is MomentLabel => typeof v === 'string' && (MOMENT_LABELS as readonly string[]).includes(v);

export interface LabelWord { start: number; end: number; text: string; speaker?: string }

export interface LabelInput {
  /** The words inside the candidate, in order. */
  words: ReadonlyArray<LabelWord>;
  /** The candidate's text when no words are at hand (older rows). */
  text?: string;
  /** Sound and picture moments measured by detection (Clip.signals.av). */
  av?: Partial<Record<string, number>>;
}

export interface HeuristicLabel { label: MomentLabel; reason: string; strength: number }

const LAUGH_MARK = /\[(?:laugh|laughs|laughter|laughing)\]|\((?:laugh|laughs|laughter|laughing)\)|\b(?:ha){2,}\b|\bhaha+\b|\blol\b/gi;
const NUMBER = /\b\d+(?:[.,]\d+)?\s?(?:%|percent\b)?/g;

/** Phrases per label; the first one found is quoted in the reason. */
const PHRASES: Record<'insight' | 'advice' | 'hot-take' | 'story' | 'disagree', readonly string[]> = {
  insight: ['the key is', 'the secret is', 'what i learned', 'the lesson', 'turns out', 'the reason is', 'the truth is', 'the real problem', 'the biggest mistake', 'what matters is'],
  advice: ['you should', 'you need to', 'make sure', 'my advice', 'the trick is', 'try to', 'start with', 'stop doing', 'if you want to', 'never ever'],
  'hot-take': ['unpopular opinion', 'hot take', 'overrated', 'underrated', 'nobody talks about', 'everyone is wrong', 'controversial', 'is a lie', 'is dead', 'i don\'t care what'],
  story: ['i remember', 'one time', 'years ago', 'when i was', 'back then', 'so there i was', 'the first time', 'true story', 'long story short'],
  disagree: ['i disagree', 'that\'s not true', 'that is not true', 'no, but', 'i don\'t agree', 'hold on', 'wait, no', 'not really', 'i don\'t think so'],
};

const norm = (s: string) => ` ${s.toLowerCase().replace(/[‘’]/g, '\'').replace(/\s+/g, ' ')} `;

function phraseHits(text: string, list: readonly string[]): string[] {
  return list.filter((p) => text.includes(` ${p} `) || text.includes(` ${p},`) || text.includes(` ${p}.`) || text.includes(` ${p}?`) || text.includes(` ${p}!`));
}

export interface Exchange { speakers: number; turns: number; overlaps: number; answeredQuestions: number }

/** Who speaks, how often the speaker changes, how often they talk over each other, and questions answered by someone else. */
export function exchangeOf(words: ReadonlyArray<LabelWord>): Exchange {
  const people = new Set<string>();
  let turns = 0;
  let overlaps = 0;
  let answered = 0;
  let asked: { by: string; replyWords: number } | null = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.speaker) continue;
    people.add(w.speaker);
    const prev = i > 0 ? words[i - 1] : null;
    if (prev?.speaker && prev.speaker !== w.speaker) {
      turns++;
      if (w.start < prev.end - 0.05) overlaps++;
    }
    if (asked && w.speaker !== asked.by) {
      asked.replyWords++;
      if (asked.replyWords === 8) { answered++; asked = null; }
    } else if (asked && w.speaker === asked.by && asked.replyWords > 0) asked = null;
    if (/\?["')\]]*$/.test(w.text)) asked = { by: w.speaker, replyWords: 0 };
  }
  return { speakers: people.size, turns, overlaps, answeredQuestions: answered };
}

const quote = (p: string) => `Says "${p}"`;

function laughOf(text: string, av: LabelInput['av']): HeuristicLabel | null {
  const marks = (text.match(LAUGH_MARK) ?? []).length;
  const heard = (av?.laughter ?? 0) > 0;
  if (!marks && !heard) return null;
  return { label: 'laugh', reason: marks ? 'Laughter in the transcript' : 'Laughter heard in the take', strength: marks * 2 + (heard ? 2 : 0) };
}

function debateOf(text: string, ex: Exchange, av: LabelInput['av']): HeuristicLabel | null {
  const pushback = phraseHits(text, PHRASES.disagree);
  const lively = (av?.lively ?? 0) > 0;
  if (ex.speakers < 2 || ex.turns < 2) return null;
  if (ex.overlaps >= 2 || (lively && ex.turns >= 3)) {
    return { label: 'debate', reason: 'People talk over each other', strength: 2 + Math.min(ex.overlaps, 3) + pushback.length };
  }
  if (pushback.length) return { label: 'debate', reason: `A back-and-forth: ${quote(pushback[0]).toLowerCase()}`, strength: 1 + pushback.length * 2 };
  return null;
}

function qaOf(ex: Exchange): HeuristicLabel | null {
  if (!ex.answeredQuestions) return null;
  return { label: 'qa', reason: 'A question and a full answer from someone else', strength: 1.5 + ex.answeredQuestions };
}

function phraseLabel(text: string, label: 'advice' | 'hot-take' | 'story'): HeuristicLabel | null {
  const hits = phraseHits(text, PHRASES[label]);
  return hits.length ? { label, reason: quote(hits[0]), strength: hits.length * 2 } : null;
}

function insightOf(text: string): HeuristicLabel | null {
  const hits = phraseHits(text, PHRASES.insight);
  const numbers = (text.match(NUMBER) ?? []).length;
  if (!hits.length && numbers < 2) return null;
  const reason = hits.length ? quote(hits[0]) + (numbers ? ' with numbers' : '') : 'Specific numbers';
  return { label: 'insight', reason, strength: hits.length * 2 + Math.min(numbers, 3) * 0.5 };
}

/** The strongest label for a candidate, or null when nothing in it stands out. Ties go to the earlier detector. */
export function labelMoment(input: LabelInput): HeuristicLabel | null {
  const raw = input.words.length ? input.words.map((w) => w.text.trim()).join(' ') : (input.text ?? '');
  const text = norm(raw);
  const ex = exchangeOf(input.words);
  const found = [
    laughOf(text, input.av), debateOf(text, ex, input.av), qaOf(ex),
    phraseLabel(text, 'hot-take'), insightOf(text), phraseLabel(text, 'advice'), phraseLabel(text, 'story'),
  ].filter((x): x is HeuristicLabel => x !== null);
  let best: HeuristicLabel | null = null;
  for (const f of found) if (!best || f.strength > best.strength) best = f;
  return best;
}
