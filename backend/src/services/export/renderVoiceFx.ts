import fs from 'fs';
import type { EditDoc } from '../../utils/editSchema';
import { hasVoiceFx, voiceFilter, type VoiceFx } from '../../utils/voiceFx';
import { hasMixFx, mixFilter, type PersonMix } from '../../utils/mix';
import { runFfmpeg } from './ffmpegRun';
import { SAMPLE_RATE } from './planTimeline';

/**
 * A person's voice EQ and noise gate in the export (utils/voiceFx.ts, the preview's numbers word for
 * word): their edited raw sound is run once through ffmpeg `biquad` and `agate` in double precision,
 * before the clip volume curve and their volume, as the preview does (player/voiceChain.ts). The
 * edited sound is gated as one stream, so the gate's state carries across cuts as it does in the
 * preview, which plays the same stream. Their mix EQ and compressor (utils/mix.ts) follow in the same
 * pass, as in the preview's voice chain.
 */

/** A person's own-sound treatment: voice EQ and gate, and `mix` (EQ and compressor) when set. */
export type PersonFx = VoiceFx & { mix?: PersonMix };

/** The person's voice and mix settings when they change anything. */
export function voiceFxOf(doc: Pick<EditDoc, 'people'>, personId: string): PersonFx | undefined {
  const p = doc.people[personId];
  const voice = hasVoiceFx(p?.voice) ? p?.voice : undefined;
  const mix = hasMixFx(p?.mix) ? p?.mix : undefined;
  if (!voice && !mix) return undefined;
  return { ...(voice ?? {}), ...(mix ? { mix } : {}) };
}

/** The ffmpeg filters for a person's treatment, in the preview's order. */
export const personFilter = (fx: PersonFx): string => [voiceFilter(fx, SAMPLE_RATE), mixFilter(fx.mix, SAMPLE_RATE)].filter(Boolean).join(',');

/** Writes raw 16-bit `inPath` (`channels` interleaved, 48 kHz) to `outPath` through the person's voice filters. Via a part file, so a stopped run leaves nothing that looks finished. */
export async function applyVoiceFx(inPath: string, outPath: string, channels: number, fx: PersonFx, ctx: { signal: AbortSignal }): Promise<void> {
  const part = `${outPath}.part`;
  try {
    await runFfmpeg([
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), '-i', inPath,
      '-af', `aformat=sample_fmts=dbl,${personFilter(fx)}`, '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), part,
    ], ctx);
  } catch (error) {
    fs.rmSync(part, { force: true });
    throw error;
  }
  fs.renameSync(part, outPath);
}
