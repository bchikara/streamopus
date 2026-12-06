import { srtOf, vttOf, stamp, windowCues } from '../../utils/subtitleFile';
import { wordsToCues, type TimedWord } from '../podcast/transcriptCues';

/**
 * A take's transcript as the three files people ask for (plain text, SRT,
 * VTT) and a clip's captions as SRT, through the same cue maker and writers
 * as podcast transcripts and editor caption files. Pure.
 */

export interface TranscriptLean { words?: TimedWord[]; speakers?: Array<{ id: string; name?: string; sameAs?: string }>; fullText?: string; language?: string }

function namesOf(t: TranscriptLean): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of t.speakers ?? []) if (s.name) names.set(s.id, s.name);
  for (const s of t.speakers ?? []) if (s.sameAs && names.has(s.sameAs)) names.set(s.id, names.get(s.sameAs)!);
  return names;
}

const cuesOf = (t: TranscriptLean) => wordsToCues(t.words ?? [], namesOf(t));

/** "[00:01:02] Sam: what was said", one cue a line; the stored full text when there are no timed words. */
export function plainTranscript(t: TranscriptLean): string {
  const cues = cuesOf(t);
  if (!cues.length) return `${(t.fullText ?? '').trim()}\n`;
  return `${cues.map((c) => `[${stamp(c.start, '.').slice(0, 8)}] ${c.speaker ? `${c.speaker}: ` : ''}${c.text}`).join('\n')}\n`;
}

/** The take's transcript files, each named; none when there is nothing in it. */
export function transcriptTexts(t: TranscriptLean): Array<{ name: string; body: string }> {
  const cues = cuesOf(t);
  if (!cues.length && !(t.fullText ?? '').trim()) return [];
  return [
    { name: 'transcript.txt', body: plainTranscript(t) },
    ...(cues.length ? [{ name: 'transcript.srt', body: srtOf(cues) }, { name: 'transcript.vtt', body: vttOf(cues) }] : []),
  ];
}

/** A clip's captions (SRT, timed from the clip's start), or null when no word falls inside it. */
export function clipCaptions(t: TranscriptLean, startSec: number, endSec: number): string | null {
  const cues = windowCues(cuesOf(t), startSec, endSec);
  return cues.length ? srtOf(cues) : null;
}
