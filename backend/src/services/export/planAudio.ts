import { TAKE_SOUND, type EditDoc } from '../../utils/editSchema';
import { rowKeys, rowPoints, type GainPoint } from '../../utils/clipGain';
import { FPS, SAMPLE_RATE, samplesPerFrame, type AudioCut } from './planTimeline';
import { isSilent } from './timing';
import { duckOptions, panFilter } from '../../utils/mix';

/**
 * The sound half of the export planner: where each stretch of a person's
 * sound lands in the edit (in samples), the ffmpeg graph that mixes people
 * with the added sounds, and the loudness step. Pure, no I/O (checked by
 * __checks__/export-plan.check.ts).
 */

export type AudioFormat = 'wav' | 'mp3' | 'm4a';
/**
 * The true-peak ceiling of a finished file: -1 dBTP, what EBU R128, Apple
 * Podcasts (-16 LUFS) and Spotify and YouTube (-14 LUFS) all ask for. The
 * limiter starts at this ceiling; when AAC or MP3 encoding puts a peak back
 * over it, the finished file is measured and the limiter is held lower by
 * that much (renderAudio.ts toTarget), so the headroom is only spent when the
 * encoder really needs it.
 */
export const TRUE_PEAK_DB = -1;
/**
 * Half the length of the crossfade at a cut (10 ms each side of the join, 20 ms
 * in all). Most cuts made by deleting words land in sound, so the sound before
 * the cut is faded into the sound after it instead of stepping from one to the
 * other. Clips that touch in the take are one run and play straight through.
 * Why 20 ms (research 2026-11-23): REAPER's automatic fade and Avid's advice for
 * click-free punch-ins are about 10 ms, dialogue editors batch-fade at up to
 * 30 ms, Descript fades a few samples; 8 ms still let a low voice (100 Hz, a
 * 10 ms cycle) step at a cut, and much past 30 ms the cut sound starts to be
 * heard. The preview uses the same length (player/channel.ts FADE_SEC).
 */
export const CUT_FADE_SAMPLES = 480;

/** Equal-power crossfade gains at step `n` of `total`: what leaves is multiplied by `out`, what arrives by `in` (out^2 + in^2 = 1). */
export function crossfadeGains(n: number, total: number): { out: number; in: number } {
  const angle = ((n + 0.5) / total) * (Math.PI / 2);
  return { out: Math.cos(angle), in: Math.sin(angle) };
}

/**
 * A stretch of a person's sound: `samples` long in the edit from `destSample`, read from `srcSample` of their file.
 * Played at another speed (`speed`, renderTempo.ts) it reads `srcSamples` samples and is retimed to `samples`.
 */
export interface SliceCut { srcSample: number; samples: number; destSample: number; speed?: number; srcSamples?: number }
/** `voice`: a voiceover recorded in the editor; it is speech, so it lowers the ducked sounds as a person does and is never ducked itself. */
export interface PlannedSound {
  input: number; start: number; end: number; at: number; volume: number; fadeIn: number; fadeOut: number; duck: boolean; voice?: boolean;
  /** Volume points as seconds from the sound's own start, multipliers (utils/clipGain.ts rowKeys with `at` 0); absent when there are none. */
  keys?: GainPoint[];
}

/** The stretches that are heard: reversed clips and freeze frames are picture only (utils/clipTime.ts). */
export function sliceCuts(cuts: AudioCut[], fps: number = FPS): SliceCut[] {
  const spf = samplesPerFrame(fps);
  return cuts.filter((c) => !isSilent(c)).map((c) => ({
    // Samples into the source's own file: its place on the source axis taken off (planTimeline.ts AudioCut).
    srcSample: Math.round((c.srcStart - (c.offset ?? 0)) * SAMPLE_RATE),
    samples: c.frames * spf,
    destSample: c.startFrame * spf,
    ...(c.speed !== undefined && c.speed !== 1 ? { speed: c.speed, srcSamples: Math.round(c.frames * spf * c.speed) } : {}),
  }));
}

/** The added sounds that are heard at all: placed before the edit ends, with some volume. `input` counts in the order kept. */
export function plannedSounds(doc: Pick<EditDoc, 'sounds'>, durationSec: number): Array<PlannedSound & { src: string }> {
  const out: Array<PlannedSound & { src: string }> = [];
  for (const s of doc.sounds) {
    // A detached clip sound is the take's own voices, placed per person (planClipAudio.ts).
    if (s.src === TAKE_SOUND) continue;
    if (s.at >= durationSec || s.volume <= 0 || s.end <= s.start) continue;
    const length = s.end - s.start;
    out.push({
      input: out.length, src: s.src, start: s.start, end: s.end, at: s.at, volume: s.volume,
      fadeIn: Math.min(s.fadeIn ?? 0, length), fadeOut: Math.min(s.fadeOut ?? 0, length),
      ...(s.kind === 'voice' ? { duck: false, voice: true } : { duck: s.duck === true }),
      ...(s.keys?.length ? { keys: rowKeys(0, s.start, s.keys) } : {}),
    });
  }
  return out;
}

const n3 = (n: number) => n.toFixed(3);

/** A stretch of EDITED seconds where the people's own sound is muted. */
export interface QuietRange { from: number; to: number }
/** How long the people's sound takes to fade out at the start of a quiet stretch and back in at its end (the cut fade's length). */
export const QUIET_FADE_SEC = 0.02;

/**
 * Where the people's original sound is muted: under every heard voiceover marked `replace`
 * (the editor's "replace selection"), clipped to the edit, overlapping stretches merged.
 * Mirrors frontend lib/edit/voiceover.ts quietRanges.
 */
export function quietRanges(doc: Pick<EditDoc, 'sounds'>, durationSec: number): QuietRange[] {
  const raw = doc.sounds
    .filter((s) => s.kind === 'voice' && s.replace === true && s.volume > 0 && s.end > s.start && s.at < durationSec)
    .map((s) => ({ from: s.at, to: Math.min(durationSec, s.at + (s.end - s.start)) }))
    .sort((a, b) => a.from - b.from);
  const out: QuietRange[] = [];
  for (const r of raw) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to + 1e-6) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/**
 * The people's gain over time as an ffmpeg expression in `t`: 1, falling to 0 over QUIET_FADE_SEC
 * from the start of each quiet stretch and back to 1 over its last QUIET_FADE_SEC. Written for a
 * single-quoted filter option, where commas need no escaping.
 */
export function quietExpr(ranges: QuietRange[]): string {
  const f = QUIET_FADE_SEC.toFixed(3);
  return ranges.map((r) => `(1-clip(min(t-${n3(r.from)},${n3(r.to)}-t)/${f},0,1))`).join('*');
}
/**
 * Ends a chain at exactly `totalSamples`. The last step cuts the sound into
 * frames of its own: ffmpeg's trim leaves the length of the frame it cut on
 * the last frame, and an encoder then writes a file that claims to be up to a
 * frame of sound longer than it is.
 */
const exactly = (totalSamples: number) => `apad=whole_len=${totalSamples},atrim=end_sample=${totalSamples},asetnsamples=n=1024:p=0`;
const STEREO = 'aformat=sample_fmts=fltp:channel_layouts=stereo';

/**
 * A level curve (straight lines between points, seconds from 0) as an ffmpeg expression in `t`: the first
 * level plus one clipped ramp per stretch, so it stays flat and short however many points there are. `t` is
 * taken at the middle of each 96-sample frame (1 ms in), so the steps it is evaluated in sit on the line.
 */
export function curveExpr(points: ReadonlyArray<GainPoint>): string {
  if (points.length === 0) return '1';
  const T = '(t+0.001)';
  const terms = [points[0][1].toFixed(6)];
  for (let i = 0; i + 1 < points.length; i++) {
    const [t0, g0] = points[i];
    const [t1, g1] = points[i + 1];
    const dg = g1 - g0;
    if (Math.abs(dg) < 1e-9) continue;
    terms.push(t1 - t0 < 1e-6 ? `${dg.toFixed(6)}*gte(${T},${t0.toFixed(6)})` : `${dg.toFixed(6)}*clip((${T}-${t0.toFixed(6)})/${(t1 - t0).toFixed(6)},0,1)`);
  }
  return terms.join('+');
}

function soundChain(s: PlannedSound, inputIndex: number, label: string): string {
  const length = s.end - s.start;
  const parts = [`[${inputIndex}:a:0]atrim=start=${n3(s.start)}:end=${n3(s.end)}`, 'asetpts=PTS-STARTPTS', `aresample=${SAMPLE_RATE}`, STEREO];
  if (s.keys && s.keys.length) {
    // With volume points the whole level (volume, points, fades) is the preview's own curve (utils/clipGain.ts rowPoints).
    const curve = rowPoints(0, length, s.volume, s.fadeIn, s.fadeOut, s.keys);
    parts.push('asetnsamples=n=96:p=0', `volume='${curveExpr(curve)}':eval=frame`, `adelay=${Math.round(s.at * 1000)}:all=1`);
    return `${parts.join(',')}[${label}]`;
  }
  if (s.fadeIn > 0) parts.push(`afade=t=in:st=0:d=${n3(s.fadeIn)}`);
  if (s.fadeOut > 0) parts.push(`afade=t=out:st=${n3(Math.max(0, length - s.fadeOut))}:d=${n3(s.fadeOut)}`);
  parts.push(`volume=${n3(s.volume)}`, `adelay=${Math.round(s.at * 1000)}:all=1`);
  return `${parts.join(',')}[${label}]`;
}

/** Per-person pan (-1..1, by input order) and the ducking depth in dB. */
export interface MixOptions { pans?: ReadonlyArray<number | undefined>; duckDb?: number }

const mixOf = (labels: string[], out: string) => (labels.length === 1
  ? `[${labels[0]}]anull[${out}]`
  : `${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[${out}]`);

/**
 * The mix: inputs 0..voices-1 are each person's edited sound (already cut to
 * the edit's length), then the added sounds. Sounds marked `duck` are turned
 * down while anyone is speaking (the speech drives a compressor on them).
 * Voiceovers (`voice`) are speech: they join the people's sound before it
 * keys the ducking. `quiet` mutes the people (not the voiceovers) over those
 * stretches with short fades, evaluated every 2 ms so the fade is smooth. The
 * result, `[mix]`, is exactly `totalSamples` long. Without voiceovers or quiet
 * stretches the graph is exactly what it was before they existed.
 * `opts.pans`: each person's pan (utils/mix.ts panFilter) after their volume;
 * `opts.duckDb`: how far the ducked sounds go down (absent: the automatic ducking).
 * Without them the graph is unchanged too.
 */
export function mixGraph(gains: number[], sounds: PlannedSound[], totalSamples: number, quiet: QuietRange[] = [], opts: MixOptions = {}): string {
  const f: string[] = [];
  const spoken = sounds.map((s, k) => (s.voice ? `s${k}` : '')).filter(Boolean);
  const people = spoken.length || quiet.length ? 'people' : 'speech';
  const voiceLabels = gains.map((g, i) => {
    const pan = panFilter(opts.pans?.[i]);
    f.push(`[${i}:a:0]${STEREO},volume=${n3(g)}${pan ? `,${pan}` : ''}[p${i}]`);
    return `p${i}`;
  });
  if (voiceLabels.length) f.push(mixOf(voiceLabels, people));
  else f.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${totalSamples},${STEREO}[${people}]`);
  if (people === 'people') {
    if (quiet.length) f.push(`[people]asetnsamples=n=96:p=0,volume='${quietExpr(quiet)}':eval=frame[quieted]`);
    f.push(mixOf([quiet.length ? 'quieted' : 'people', ...spoken], 'speech'));
  }
  sounds.forEach((s, k) => f.push(soundChain(s, gains.length + s.input, `s${k}`)));
  const ducked = sounds.map((s, k) => (s.duck && !s.voice ? `s${k}` : '')).filter(Boolean);
  const plain = sounds.map((s, k) => (s.duck || s.voice ? '' : `s${k}`)).filter(Boolean);
  const finals = ['speechOut', ...plain];
  if (ducked.length) {
    f.push('[speech]asplit=2[speechOut][key]');
    f.push(mixOf(ducked, 'toDuck'));
    f.push(`[toDuck][key]sidechaincompress=${duckOptions(opts.duckDb)}[ducked]`);
    finals.push('ducked');
  } else f.push('[speech]anull[speechOut]');
  f.push(mixOf(finals, 'sum'));
  f.push(`[sum]${exactly(totalSamples)}[mix]`);
  return f.join(';');
}

/** Measures `[mix]` (first pass): integrated loudness and true peak are printed at the end. */
export const measureFilter = (): string => '[mix]ebur128=peak=true:framelog=verbose[out]';

/**
 * Brings `[mix]` to a loudness target (second pass): one fixed gain for the
 * whole edit, so the dynamics stay as recorded, then a limiter that holds the
 * peaks under `ceilingDb`. The limiter works at four times the sample rate so
 * it sees the peaks between samples (true peak), and gives back the 5 ms it
 * looks ahead, so the sound stays in step with the picture.
 */
export function gainLimitFilter(gainDb: number, ceilingDb: number, totalSamples: number): string {
  const limit = Math.min(1, Math.max(0.0625, 10 ** (ceilingDb / 20)));
  return `[mix]volume=${gainDb.toFixed(2)}dB,aresample=${SAMPLE_RATE * 4},alimiter=limit=${limit.toFixed(4)}:level=false:attack=5:release=100:latency=true,aresample=${SAMPLE_RATE},${exactly(totalSamples)}[out]`;
}

/** No loudness target: the mix as it is, with a limiter so several people talking at once cannot clip. `latency` takes out the 5 ms the limiter looks ahead. */
export const limiterFilter = (totalSamples: number): string => `[mix]alimiter=limit=0.891:level=false:attack=5:release=50:latency=true,${exactly(totalSamples)}[out]`;

/** Integrated loudness and true peak from an `ebur128=peak=true` summary. */
export function parseEbur128(stderr: string): { integrated: number; truePeak: number } | null {
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const i = /I:\s+(-?[\d.]+) LUFS/.exec(summary);
  const p = /Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(summary);
  if (!i) return null;
  return { integrated: Number(i[1]), truePeak: p && p[1] !== '-inf' ? Number(p[1]) : -120 };
}

export const AUDIO_EXT: Record<AudioFormat, string> = { wav: 'wav', mp3: 'mp3', m4a: 'm4a' };
export const AUDIO_MIME: Record<AudioFormat, string> = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4' };

export function audioEncodeArgs(format: AudioFormat): string[] {
  if (format === 'wav') return ['-c:a', 'pcm_s16le', '-ar', String(SAMPLE_RATE), '-rf64', 'auto', '-f', 'wav'];
  if (format === 'mp3') return ['-c:a', 'libmp3lame', '-b:a', '192k', '-ar', String(SAMPLE_RATE), '-f', 'mp3'];
  return ['-c:a', 'aac', '-b:a', '192k', '-ar', String(SAMPLE_RATE), '-movflags', '+faststart', '-f', 'ipod'];
}

/** Raw 16-bit sound, the form each person's edited sound is kept in while an export runs. */
export const pcmInputArgs = (path: string, channels: number): string[] => ['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), '-i', path];
