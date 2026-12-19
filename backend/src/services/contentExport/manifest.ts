import { KEEP_DAYS } from '../../utils/contentExportRules';
import type { PlannedFile } from './types';

/**
 * The manifest (manifest.json, the same in every part) and the read-me of a
 * content export. The manifest lists every file: the part it is in, or the
 * link number it is offered as when it is larger than a part, its size and
 * kind, and which take it belongs to; and every file that could not be
 * included, with why. Pure.
 */

export interface Plan {
  createdAt: Date;
  placed: Array<{ file: PlannedFile; part: number; link: number }>;
  totalParts: number;
  missing: Array<{ path: string; reason: string }>;
  recordings: number;
}

export const MANIFEST_FORMAT = 'cue-content-export';
export const MANIFEST_VERSION = 1;

export function manifestOf(plan: Plan, scopeLabel: string) {
  return {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    createdAt: plan.createdAt.toISOString(),
    covers: scopeLabel,
    parts: plan.totalParts,
    recordings: plan.recordings,
    files: plan.placed.map(({ file, part, link }) => ({
      path: file.path, kind: file.kind, sizeBytes: file.sizeBytes,
      ...(part > 0 ? { part } : { link }),
      ...(file.about ? { recordingId: file.about.recordingId, recording: file.about.recording, show: file.about.show } : {}),
    })),
    missing: plan.missing,
    notIncluded: [
      'Takes, edits and podcast episodes in the Trash.',
      'Account settings, sign-ins and stream keys: use Settings > Privacy & data > Download my data for your account data.',
    ],
  };
}

export function readmeOf(plan: Plan, part: number, scopeLabel: string): string {
  const links = plan.placed.filter((p) => p.link > 0).length;
  return [
    `Your Cue content: ${scopeLabel}`,
    `Made ${plan.createdAt.toISOString().slice(0, 10)}. This is part ${part} of ${plan.totalParts}.`,
    '',
    'shows/<show>/<date> <take>/   one folder for every take:',
    '  tracks/          the original file of every camera, microphone and screen',
    '  mixed.*          the mixed recording of the whole show, when there is one',
    '  transcript.*     the transcript as plain text, SRT and VTT',
    '  edits/           the files exported from each edit',
    '  clips/           made clips, their captions (SRT) and clips.json',
    '  writing/         show notes and other writing, as Markdown',
    '  show-notes.json  the same writing, titles and chapters as JSON',
    'posts.json         every post made from Cue, with where it went and its results',
    'podcasts/          your podcasts, every episode and podcast.json',
    'manifest.json      every file, which part it is in, and anything left out',
    '',
    links ? `${links} file(s) were too large for an archive; download them from the same page in Cue (manifest.json lists them under "link").` : '',
    `Download links work for ${KEEP_DAYS} days from when the export was ready.`,
    '',
  ].join('\n');
}
