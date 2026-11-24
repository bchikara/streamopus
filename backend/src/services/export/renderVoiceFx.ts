import fs from 'fs';
import type { EditDoc } from '../../utils/editSchema';
import { hasVoiceFx, voiceFilter, type VoiceFx } from '../../utils/voiceFx';
import { runFfmpeg } from './ffmpegRun';
import { SAMPLE_RATE } from './planTimeline';

/**
 * A person's voice EQ and noise gate in the export (utils/voiceFx.ts, the preview's numbers word for
 * word): their edited raw sound is run once through ffmpeg `biquad` and `agate` in double precision,
 * before the clip volume curve and their volume, as the preview does (player/voiceChain.ts). The
 * edited sound is gated as one stream, so the gate's state carries across cuts as it does in the
 * preview, which plays the same stream.
 */

/** The person's voice settings when they change anything. */
export function voiceFxOf(doc: Pick<EditDoc, 'people'>, personId: string): VoiceFx | undefined {
  const fx = doc.people[personId]?.voice;
  return hasVoiceFx(fx) ? fx : undefined;
}

/** Writes raw 16-bit `inPath` (`channels` interleaved, 48 kHz) to `outPath` through the person's voice filters. Via a part file, so a stopped run leaves nothing that looks finished. */
export async function applyVoiceFx(inPath: string, outPath: string, channels: number, fx: VoiceFx, ctx: { signal: AbortSignal }): Promise<void> {
  const part = `${outPath}.part`;
  try {
    await runFfmpeg([
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), '-i', inPath,
      '-af', `aformat=sample_fmts=dbl,${voiceFilter(fx, SAMPLE_RATE)}`, '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), part,
    ], ctx);
  } catch (error) {
    fs.rmSync(part, { force: true });
    throw error;
  }
  fs.renameSync(part, outPath);
}
