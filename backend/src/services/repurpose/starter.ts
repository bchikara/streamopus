import type { RepurposeKind } from '../../models/RepurposeDraft';
import { fit, keySentences, sentencesIn, stamp, type FoundLink, type Sentence } from './transcriptFacts';

/**
 * The starter drafts Cue writes without AI: built only from the take's own
 * words, chapters and the links said in it, as Markdown the owner finishes.
 * Show notes are nearly complete this way (summary sentences, chapters with
 * timestamps, links); the blog post, newsletter and posts are an outline in
 * the speaker's own lines. Pure (checked by __checks__/repurpose.check.ts).
 */

export interface RepurposeChapter { start: number; title: string }

export interface RepurposeFacts {
  title: string;
  sentences: Sentence[];
  chapters: RepurposeChapter[];
  links: FoundLink[];
}

export const X_POST_LIMIT = 280;
export const LINKEDIN_LIMIT = 3000;
export const THREAD_SEPARATOR = '\n\n---\n\n';

const quote = (s: Sentence): string => s.text.replace(/\s+/g, ' ').trim();

/** Chapters sorted, the first at 0:00; fewer than two say nothing a reader needs. */
export function usableChapters(chapters: readonly RepurposeChapter[]): RepurposeChapter[] {
  const sorted = [...chapters].filter((c) => c.title.trim()).sort((a, b) => a.start - b.start);
  if (sorted.length < 2) return [];
  return sorted.map((c, i) => ({ start: i === 0 ? 0 : c.start, title: c.title.trim() }));
}

export function chapterLines(chapters: readonly RepurposeChapter[]): string[] {
  const hours = chapters.some((c) => c.start >= 3600);
  return chapters.map((c) => `- ${stamp(c.start, hours)} ${c.title}`);
}

export function linkLines(links: readonly FoundLink[]): string[] {
  return links.map((l) => `- [${l.label}](${l.url}) (mentioned at ${stamp(l.at)})`);
}

/** Each chapter with the time range it covers (to the next chapter, or the end). */
function ranges(chapters: readonly RepurposeChapter[]): Array<RepurposeChapter & { end: number }> {
  return chapters.map((c, i) => ({ ...c, end: chapters[i + 1]?.start ?? Number.POSITIVE_INFINITY }));
}

function showNotes(f: RepurposeFacts): string {
  const summary = keySentences(f.sentences, 3).map(quote).join(' ');
  const chapters = usableChapters(f.chapters);
  const parts = [`# ${f.title}`, '## Summary', summary || 'Add a two-line summary of this episode.'];
  if (chapters.length) parts.push('## Chapters', chapterLines(chapters).join('\n'));
  if (f.links.length) parts.push('## Links mentioned', linkLines(f.links).join('\n'));
  return parts.join('\n\n');
}

function blog(f: RepurposeFacts): string {
  const chapters = usableChapters(f.chapters);
  const intro = keySentences(f.sentences, 2).map(quote).join(' ');
  const parts = [`# ${f.title}`, intro || 'Open with the question this recording answers.'];
  if (chapters.length) {
    for (const c of ranges(chapters)) {
      const body = sentencesIn(f.sentences, c.start, c.end, 3).map(quote).join(' ');
      parts.push(`## ${c.title}`, body || 'Write this section.');
    }
  } else {
    parts.push('## What we talked about', keySentences(f.sentences, 6).map((s) => `- ${quote(s)}`).join('\n') || 'Write the main points.');
  }
  if (f.links.length) parts.push('## Links', linkLines(f.links).join('\n'));
  return parts.join('\n\n');
}

function newsletter(f: RepurposeFacts): string {
  const chapters = usableChapters(f.chapters);
  const lead = keySentences(f.sentences, 2).map(quote).join(' ');
  const parts = [`Subject: ${f.title}`, 'Hi there,', lead || 'Say in two lines why this one is worth their time.'];
  if (chapters.length) parts.push('In this one:', chapters.map((c) => `- ${c.title}`).join('\n'));
  if (f.links.length) parts.push('Links from the episode:', f.links.map((l) => `- ${l.url}`).join('\n'));
  parts.push('Listen to the full episode: [add the link]', 'Thanks for reading,\n[your name]');
  return parts.join('\n\n');
}

/** One post per chapter (its best line), opened by the title and the take's best line; numbered n/total. */
function xThread(f: RepurposeFacts): string {
  const chapters = usableChapters(f.chapters);
  const lead = keySentences(f.sentences, 1)[0];
  const body = chapters.length
    ? ranges(chapters).map((c) => {
      const line = sentencesIn(f.sentences, c.start, c.end, 1)[0];
      return line ? `${c.title}: "${quote(line)}"` : c.title;
    })
    : keySentences(f.sentences, 5).slice(1).map((s) => `"${quote(s)}"`);
  const posts = [`${f.title}${lead ? `\n\n"${quote(lead)}"` : ''}`, ...body, 'Full episode: [add the link]'];
  return posts.map((p, i) => {
    const tag = ` ${i + 1}/${posts.length}`;
    return `${fit(p, X_POST_LIMIT - tag.length)}${tag}`;
  }).join(THREAD_SEPARATOR);
}

function linkedin(f: RepurposeFacts): string {
  const chapters = usableChapters(f.chapters);
  const lead = keySentences(f.sentences, 1)[0];
  const points = chapters.length ? chapters.map((c) => `- ${c.title}`) : keySentences(f.sentences, 4).map((s) => `- ${quote(s)}`);
  const text = [lead ? `"${quote(lead)}"` : f.title, `From ${f.title}. What we covered:`, points.join('\n'), 'Full episode: [add the link]'].join('\n\n');
  return fit(text, LINKEDIN_LIMIT);
}

const WRITERS: Record<RepurposeKind, (f: RepurposeFacts) => string> = {
  'show-notes': showNotes, blog, newsletter, 'x-thread': xThread, linkedin,
};

export const starterDraft = (kind: RepurposeKind, facts: RepurposeFacts): string => WRITERS[kind](facts);
