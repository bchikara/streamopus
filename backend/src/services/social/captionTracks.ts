import { srtOf, windowCues, type FileCue } from '../../utils/subtitleFile';
import { placeAnchor, type AnchorDoc } from '../../utils/reviewAnchor';
import { wordsToCues, type TimedWord } from '../podcast/transcriptCues';
import { languageName } from '../../utils/languages/catalog';

/**
 * The caption tracks a long video export takes to YouTube (captions.insert):
 * the transcript in its own language and each translation picked, as SRT
 * through the caption export's own writer (utils/subtitleFile.ts srtOf, so
 * right-to-left lines carry their RLE..PDF marks). The transcript and its
 * timed translation lines are on the take's clock (SOURCE seconds); each cue
 * is moved onto the export's clock through the document the export was
 * rendered from (cuts drop their words, a cue cut in half keeps the part
 * that is seen), then cut to the exported range and the file's length.
 * When the editor sent its own captions with the export (subtitleCues,
 * EDITED seconds) they are the original track, exactly as in the export's
 * caption files. Pure (checked by __checks__/youtube-captions.check.ts).
 */

export interface TranslationLean { language: string; lines?: Array<{ start: number; end: number; text: string; speaker?: string }> }
export interface TranscriptForCaptions {
  language?: string;
  words?: TimedWord[];
  speakers?: Array<{ id: string; name?: string; sameAs?: string }>;
  translations?: TranslationLean[];
}

export interface ExportForCaptions {
  doc?: unknown;
  range?: { from: number; to: number } | null;
  durationSec?: number;
  subtitles?: { language?: string } | null;
  subtitleCues?: FileCue[];
}

export interface CaptionTrack { language: string; original: boolean; srt: string }

/** At most this many caption tracks a post (one upload's 400 units each). */
export const MAX_CAPTION_TRACKS = 6;

function anchorDoc(raw: unknown): AnchorDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const clips = (raw as { clips?: unknown }).clips;
  if (!Array.isArray(clips) || clips.length === 0) return null;
  const ok = clips.every((c) => c && typeof c === 'object' && Number.isFinite((c as { start?: unknown }).start) && Number.isFinite((c as { end?: unknown }).end));
  return ok ? (raw as AnchorDoc) : null;
}

function namesOf(t: TranscriptForCaptions): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of t.speakers ?? []) if (s.name) names.set(s.id, s.name);
  for (const s of t.speakers ?? []) if (s.sameAs && names.has(s.sameAs)) names.set(s.id, names.get(s.sameAs) ?? s.id);
  return names;
}

/** SOURCE-time cues on the export's clock: through the document, then the range and the file's length. */
export function onExportClock(cues: ReadonlyArray<FileCue>, exp: ExportForCaptions): FileCue[] {
  const doc = anchorDoc(exp.doc);
  const from = exp.range?.from ?? 0;
  const out: FileCue[] = [];
  for (const c of cues) {
    if (!doc) { out.push({ ...c, start: c.start - from, end: c.end - from }); continue; }
    const p = placeAnchor(doc, c.start, c.end, from);
    if (p.state === 'placed' && p.end !== undefined && p.end > p.at) out.push({ ...c, start: p.at, end: p.end });
  }
  const length = exp.durationSec ?? (exp.range ? exp.range.to - exp.range.from : Infinity);
  return windowCues(out.sort((a, b) => a.start - b.start), 0, length);
}

/** The languages a post may ask for: the transcript's own first, then each translation with timed lines. */
export function captionLanguages(t: TranscriptForCaptions | null): Array<{ language: string; original: boolean }> {
  if (!t?.language || !(t.words ?? []).length) return [];
  const extra = (t.translations ?? []).filter((x) => x.language && x.language !== t.language && (x.lines ?? []).length > 0).map((x) => ({ language: x.language, original: false }));
  return [{ language: t.language, original: true }, ...extra];
}

/** One SRT per asked language that has captions in the exported part; languages it cannot make are returned as `missing`. */
export function captionTracks(t: TranscriptForCaptions | null, exp: ExportForCaptions, asked: ReadonlyArray<string>): { tracks: CaptionTrack[]; missing: string[] } {
  const tracks: CaptionTrack[] = [];
  const missing: string[] = [];
  for (const language of [...new Set(asked)].slice(0, MAX_CAPTION_TRACKS)) {
    const cues = cuesFor(t, exp, language);
    if (cues.length) tracks.push({ language, original: language === t?.language, srt: srtOf(cues) });
    else missing.push(language);
  }
  return { tracks, missing };
}

function cuesFor(t: TranscriptForCaptions | null, exp: ExportForCaptions, language: string): FileCue[] {
  if (!t) return [];
  if (language === t.language) {
    const editorLanguage = exp.subtitles?.language;
    if (exp.subtitleCues?.length && (!editorLanguage || editorLanguage === language)) {
      const from = exp.range?.from ?? 0;
      return windowCues(exp.subtitleCues, from, from + (exp.durationSec ?? Infinity));
    }
    // Only names the owner gave are shown; a bare "Speaker 1" label is noise on YouTube.
    const names = namesOf(t);
    return onExportClock(wordsToCues(t.words ?? [], names).map(({ speaker, ...c }) => (speaker && [...names.values()].includes(speaker) ? { ...c, speaker } : c)), exp);
  }
  const lines = (t.translations ?? []).find((x) => x.language === language)?.lines ?? [];
  return onExportClock(lines.filter((l) => l.text.trim() && l.end > l.start).map((l) => ({ start: l.start, end: l.end, text: l.text })), exp);
}

const names = (codes: string[]): string => codes.map(languageName).join(', ');
const QUOTA_NOTE = "YouTube's daily limit for Cue was used up";

/** One plain line about the captions, or null when every asked language went up. */
export function captionNote(sent: string[], failed: string[], missing: string[], outOfQuota: boolean): string | null {
  const parts: string[] = [];
  if (sent.length && (failed.length || missing.length)) parts.push(`Captions added: ${names(sent)}.`);
  if (missing.length) parts.push(`No captions in ${names(missing)}: that transcript or translation has no lines in this video.`);
  if (failed.length) parts.push(`Captions in ${names(failed)} were not added${outOfQuota ? `: ${QUOTA_NOTE}. Add them in YouTube Studio, or publish again tomorrow` : '. Add them in YouTube Studio'}.`);
  return parts.length ? parts.join(' ') : null;
}
