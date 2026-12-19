import { api } from '@/lib/api';

/** Comment mood per post and per show (backend services/engage/sentiment.ts, REST /api/engage/sentiment). */

export type Sentiment = 'positive' | 'neutral' | 'negative' | 'question';
export interface SentimentCounts { positive: number; neutral: number; negative: number; question: number; total: number }
export interface MoodGroup { id: string; title: string; counts: SentimentCounts; mood: string }
export interface OpenQuestion { id: string; author: string; text: string; writtenAt: string; platform: string; post: { id: string; title: string } | null }
export interface MoodView {
  scope: 'all' | 'show' | 'post'; title: string; counts: SentimentCounts; mood: string; groups: MoodGroup[]; questions: OpenQuestion[];
  read: { ai: number; rules: number }; truncated: boolean; ai: boolean;
}
export type MoodScope = { kind: 'all' } | { kind: 'show'; id: string } | { kind: 'post'; id: string };

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

const query = (s: MoodScope): string => (s.kind === 'all' ? '' : `?${s.kind}=${encodeURIComponent(s.id)}`);
const bodyOf = (s: MoodScope): Record<string, string> => (s.kind === 'all' ? {} : { [s.kind]: s.id });
const fail = (r: Reply<unknown>, fallback: string) => ({ ok: false as const, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code });

export async function getMood(scope: MoodScope): Promise<Result<MoodView>> {
  const r = (await api.get(`/api/engage/sentiment${query(scope)}`)) as Reply<MoodView>;
  if (!r.success || !r.counts || !r.groups || !r.questions || !r.read || !r.scope) return fail(r, 'Could not load the comment mood.');
  return { ok: true, value: { scope: r.scope, title: r.title ?? '', counts: r.counts, mood: r.mood ?? '', groups: r.groups, questions: r.questions, read: r.read, truncated: Boolean(r.truncated), ai: Boolean(r.ai) } };
}

export async function readMoodWithAi(scope: MoodScope): Promise<Result<{ read: number; left: number }>> {
  const r = (await api.post('/api/engage/sentiment/read', bodyOf(scope))) as Reply<{ read: number; left: number }>;
  return r.success && typeof r.read === 'number' ? { ok: true, value: { read: r.read, left: r.left ?? 0 } } : fail(r, 'Could not read the comments with AI.');
}

export const MOOD_ORDER: Sentiment[] = ['positive', 'neutral', 'question', 'negative'];
export const MOOD_LABEL: Record<Sentiment, string> = { positive: 'Positive', neutral: 'Neutral', question: 'Questions', negative: 'Negative' };

/** Whole-number percentages that add to 100 (largest remainder), for the bar's labels. */
export function percents(c: SentimentCounts): Record<Sentiment, number> {
  const out: Record<Sentiment, number> = { positive: 0, neutral: 0, question: 0, negative: 0 };
  if (!c.total) return out;
  const raw = MOOD_ORDER.map((k) => ({ k, v: (c[k] / c.total) * 100 }));
  let left = 100 - raw.reduce((s, x) => s + Math.floor(x.v), 0);
  for (const x of [...raw].sort((a, b) => (b.v % 1) - (a.v % 1))) { out[x.k] = Math.floor(x.v) + (left > 0 ? 1 : 0); left--; }
  for (const x of raw) if (c[x.k] === 0) out[x.k] = 0;
  return out;
}
