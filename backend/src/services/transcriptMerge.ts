import { transcribeFile } from './transcribeLong';
import type { Transcript, TranscriptWord } from '../types/services';
import type { TranscriptionPart } from '../types/jobs';
import { logger } from '../utils/logger';
import { mergeTrackWords } from '../utils/trackSpeakers';

/**
 * A take with several people is transcribed person by person, from each
 * person's own microphone (Riverside and Descript do the same: separate
 * tracks give clean words and exact speakers, with no guessing who spoke).
 * Studio tracks are padded to the start of the take, so their times line up
 * and the words merge by time. The full text reads as speaker turns.
 */

/**
 * Words in order, each with its track's person. A word one microphone heard
 * from the other person (bleed) is dropped where the other track has it
 * clearer (utils/trackSpeakers.ts), so it is neither doubled nor misattributed.
 */
export function mergeWords(parts: Array<{ speaker: string; words: TranscriptWord[] }>): TranscriptWord[] {
  return mergeTrackWords(parts);
}

/** "Name: what they said" per turn, a blank line between turns; plain text when only one person speaks. */
export function turnsText(words: TranscriptWord[]): string {
  if (new Set(words.map((w) => w.speaker).filter(Boolean)).size <= 1) return words.map((w) => w.text.trim()).join(' ').trim();
  const turns: string[] = [];
  let who: string | undefined;
  let cur: string[] = [];
  const flush = () => { if (cur.length) turns.push(`${who ? `${who}: ` : ''}${cur.join(' ')}`); cur = []; };
  for (const w of words) {
    if (w.speaker !== who) { flush(); who = w.speaker; }
    cur.push(w.text.trim());
  }
  flush();
  return turns.join('\n\n');
}

/** `onProgress`: share of the whole job done, 0 to 1 (each person is an equal share, moving piece by piece). */
export async function transcribeParts(parts: TranscriptionPart[], language: string | undefined, recordingId: string, onProgress?: (share: number) => void): Promise<Transcript> {
  const results: Array<{ speaker: string; t: Transcript }> = [];
  for (const [i, p] of parts.entries()) {
    const t = await transcribeFile(p.audioPath, language, recordingId, (share) => onProgress?.((i + share) / parts.length));
    results.push({ speaker: p.speaker, t });
    logger.debug('Transcribed one person', { recordingId, speaker: p.speaker, words: t.words.length });
  }
  const words = mergeWords(results.map((r) => ({ speaker: r.speaker, words: r.t.words })));
  // The language most of the words were spoken in.
  const lead = results.slice().sort((a, b) => b.t.words.length - a.t.words.length)[0]?.t;
  return {
    ...(lead as Transcript),
    language: lead?.language ?? language ?? 'en',
    words,
    fullText: turnsText(words),
    duration: Math.max(0, ...results.map((r) => r.t.duration || 0)),
    speakerSource: 'tracks',
  };
}
