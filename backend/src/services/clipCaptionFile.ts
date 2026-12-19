import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { Transcript, type ISpeakerEntry } from '../models/Transcript';
import { resolveLabels } from './clipFollowPlan';
import { brandedPreset, buildAss, captionPreset, clipCaptionCues, type CaptionWordIn } from '../utils/clipCaptions';
import { ASPECTS, safeZoneFor, type AspectId, type Target } from '../utils/platformFormats';
import type { EffectiveClip } from './clipAdjustService';
import { badgeAss } from '../utils/clipBadge';

/**
 * The words and the ASS file behind a clip's animated captions. Words are the
 * take's transcript as corrected (a corrected word keeps its new text) with
 * merged speakers read as one person, so a phrase breaks where the talker
 * changes. The review endpoint sends the same words, so the preview matches.
 */

/** The take's words with speaker merges applied; empty when there is no transcript. */
export async function captionWordsFor(recordingId: string): Promise<CaptionWordIn[]> {
  const transcript = await Transcript.findOne({ recordingId }).select('words speakers')
    .lean<{ words?: CaptionWordIn[]; speakers?: ISpeakerEntry[] }>();
  const words = (transcript?.words ?? []).map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}) }));
  return resolveLabels(words, transcript?.speakers ?? []);
}

/** The ASS text for one shape of this cut, or null when captions are off or no word falls inside it. `accent`: the brand kit's (utils/clipCaptions brandedPreset). */
export function captionAss(words: ReadonlyArray<CaptionWordIn>, cut: EffectiveClip, aspect: AspectId, targets: readonly Target[], accent?: string | null): string | null {
  const preset = captionPreset(cut.captions);
  if (!preset) return null;
  const { cues, layout } = clipCaptionCues(words, cut, aspect, ASPECTS[aspect], safeZoneFor(targets, aspect));
  return cues.length ? buildAss(cues, brandedPreset(preset, accent), layout) : null;
}

/** Writes the shape's captions to a temp .ass file; null when there is nothing to burn. */
export function writeCaptionFile(words: ReadonlyArray<CaptionWordIn>, cut: EffectiveClip, aspect: AspectId, targets: readonly Target[], accent?: string | null): string | null {
  const ass = captionAss(words, cut, aspect, targets, accent);
  if (!ass) return null;
  const dir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `captions_${uuidv4()}_${aspect.replace(':', 'x')}.ass`);
  fs.writeFileSync(file, ass, 'utf8');
  return file;
}

/** Writes the trial's "Made with Cue" label (utils/clipBadge.ts) for one shape next to the captions, so both burn in one pass. */
export function writeBadgeFile(aspect: AspectId, lengthSec: number): string {
  const dir = path.join(os.tmpdir(), 'cue-clips');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `badge_${uuidv4()}_${aspect.replace(':', 'x')}.ass`);
  fs.writeFileSync(file, badgeAss(ASPECTS[aspect], lengthSec), 'utf8');
  return file;
}
