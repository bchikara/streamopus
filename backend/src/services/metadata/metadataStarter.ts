import type { MetadataOutput } from '../llm/prompts';
import { fit, keySentences, type Sentence } from '../repurpose/transcriptFacts';
import { contentTokens, rawTokens, isContentWord } from '../chapterText';

/**
 * Titles, description, tags and per-platform copy written WITHOUT AI
 * (tracker ai-metadata, rule mode): only the take's own words, chapter
 * titles and name, the same way the starter writing drafts are made
 * (services/repurpose/starter.ts). The result goes through the same
 * buildDraft as the AI's answer, so every platform's limit is kept the same
 * way, and it is a draft the owner reads and edits: nothing is ever posted
 * from it. Pure.
 */

export interface StarterFacts {
  takeName: string;
  sentences: Sentence[];
  chapters: Array<{ title: string }>;
}

const GENERIC_NAME = /^(?:untitled|take\s*\d*|recording\s*\d*|new recording|session\s*\d*|\d{4}-\d{2}-\d{2}.*|\d+)$/i;
const TITLE_MAX = 70;

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/^(?:(?:so|okay|ok|and|well|um|uh|yeah|right)[, ]+)+/i, '').trim();
const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Words said often in the take and with meaning, most frequent first ("sourdough", "pricing"). */
export function keyTerms(sentences: readonly Sentence[], count: number): string[] {
  const freq = new Map<string, { n: number; surface: string }>();
  for (const s of sentences) {
    for (const raw of rawTokens(s.text)) {
      if (!isContentWord(raw) || raw.length < 4) continue;
      const key = contentTokens(raw)[0] ?? raw;
      const was = freq.get(key);
      freq.set(key, { n: (was?.n ?? 0) + 1, surface: was?.surface ?? raw });
    }
  }
  return [...freq.values()].filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || a.surface.localeCompare(b.surface)).slice(0, count).map((x) => x.surface);
}

/** "Sourdough, pricing and hiring" from the first chapters (the order they come in). */
function chapterList(chapters: ReadonlyArray<{ title: string }>, max = 3): string {
  // Only short titles without commas read well in a list ("Sourdough, pricing and hiring").
  const t = chapters.map((c) => c.title.trim()).filter((x) => x && !x.includes(',') && x.split(/\s+/).length <= 4).slice(0, max);
  if (t.length < 2) return '';
  return `${t.slice(0, -1).join(', ')} and ${t[t.length - 1].charAt(0).toLowerCase()}${t[t.length - 1].slice(1)}`;
}

function titleOptions(f: StarterFacts, terms: string[], key: Sentence[]): string[] {
  const out: string[] = [];
  const add = (t: string) => { const v = fit(capital(clean(t)).replace(/[.!,;:]+$/, ''), TITLE_MAX); if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v); };
  if (f.takeName && !GENERIC_NAME.test(f.takeName.trim())) add(f.takeName);
  const question = f.sentences.find((s) => /\?$/.test(s.text.trim()) && s.words >= 5 && s.words <= 12 && terms.some((t) => s.text.toLowerCase().includes(t)));
  if (question) add(question.text);
  const list = chapterList(f.chapters);
  if (list) add(list);
  if (terms.length >= 2) add(`${capital(terms[0])} and ${terms[1]}: what we learned`);
  for (const s of key) if (s.words <= 14) add(s.text);
  if (terms.length) add(`On ${terms.slice(0, 3).join(', ')}`);
  return out.slice(0, 5);
}

const hashtag = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, '');

/** The whole draft, in the shape the AI answers with. */
export function starterMetadata(f: StarterFacts): MetadataOutput {
  const terms = keyTerms(f.sentences, 12);
  const key = keySentences(f.sentences, 4);
  const titles = titleOptions(f, terms, key);
  const summary = key.slice(0, 3).map((s) => clean(s.text)).join(' ');
  const list = chapterList(f.chapters, 5);
  const description = [summary, list ? `In this recording: ${list}.` : ''].filter(Boolean).join('\n\n');
  const hook = clean(key[0]?.text ?? titles[0] ?? '');
  const hashtags = terms.slice(0, 5).map(hashtag).filter(Boolean);
  return {
    titles,
    description,
    tags: terms,
    hashtags,
    youtube: { title: titles[0] ?? '', description },
    tiktok: { caption: fit(hook, 150) },
    linkedin: { post: [hook, ...key.slice(1, 3).map((s) => clean(s.text)), list ? `We covered ${list}.` : ''].filter(Boolean).join('\n\n') },
    instagram: { caption: [fit(hook, 300), list ? `Inside: ${list}.` : ''].filter(Boolean).join('\n\n') },
    x: { post: hook },
    facebook: { title: titles[0] ?? '', description: summary },
  };
}
