import { spawn } from 'child_process';
import {
  AudioFeatureCollector, AV_SAMPLE_RATE, LoudnessParser, MotionCollector, VIDEO_FPS, VIDEO_H, VIDEO_W, type TrackAudio,
} from '../../utils/avFeatures';
import { inputOptions } from '../export/planChunks';
import { ffArgs } from '../../utils/ffmpegInput';

/**
 * ffmpeg reads of one file for clip detection's sound and picture signals.
 * Everything is decoded small so an hour of media takes well under an hour
 * on one CPU core: sound as 16 kHz mono (and its EBU R128 momentary loudness
 * from ebur128 in the same pass), pictures as 64x36 grey at 5 frames a second.
 * Only utils/avFeatures' series are kept.
 */

const NO_STREAM = /matches no streams|does not contain any stream|Output file #0 does not contain|Stream specifier/i;

class NoStreamError extends Error {}

interface Pipe {
  args: string[];
  onData: (chunk: Buffer) => void;
  onErr?: (text: string) => void;
  signal: AbortSignal;
}

/** Runs ffmpeg feeding stdout to `onData`; rejects with what it said, NoStreamError when the file lacks the stream. */
function runPipe(p: Pipe): Promise<void> {
  return new Promise((resolve, reject) => {
    if (p.signal.aborted) { reject(new Error('Sound and picture analysis was stopped')); return; }
    const ff = spawn('ffmpeg', ffArgs('ffmpeg', p.args), { stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    const kill = () => ff.kill('SIGKILL');
    p.signal.addEventListener('abort', kill, { once: true });
    ff.stdout.on('data', p.onData);
    ff.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      p.onErr?.(text);
      for (const line of text.split('\n')) {
        if (line && !line.startsWith('lavfi.') && !line.startsWith('frame:') && said.length < 4000) said += `${line}\n`;
      }
    });
    ff.on('error', (error) => { p.signal.removeEventListener('abort', kill); reject(error); });
    ff.on('close', (code) => {
      p.signal.removeEventListener('abort', kill);
      if (code === 0) resolve();
      else if (p.signal.aborted) reject(new Error('Sound and picture analysis was stopped'));
      else if (NO_STREAM.test(said)) reject(new NoStreamError(said.trim()));
      else reject(new Error(said.trim() || `ffmpeg stopped (${code})`));
    });
  });
}

/** The sound features of a file (local path or storage address); null when it has no sound. */
export async function analyseAudio(input: string, signal: AbortSignal, person?: string): Promise<TrackAudio | null> {
  const features = new AudioFeatureCollector();
  const loudness = new LoudnessParser();
  const graph = `[0:a:0]aresample=${AV_SAMPLE_RATE},aformat=sample_fmts=s16:channel_layouts=mono,asplit=2[pcm][r];`
    + '[r]ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.M:file=pipe\\\\:2,anullsink';
  try {
    await runPipe({
      args: ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error', ...inputOptions(input), '-i', input,
        '-filter_complex', graph, '-map', '[pcm]', '-f', 's16le', 'pipe:1'],
      onData: (c) => features.push(c),
      onErr: (t) => loudness.push(t),
      signal,
    });
  } catch (error) {
    if (error instanceof NoStreamError) return null;
    throw error;
  }
  const { energyDb, bright } = features.finish();
  return { ...(person ? { person } : {}), energyDb, bright, loudness: loudness.finish() };
}

/** Movement per sampled frame of a file's picture; null when it has none. */
export async function analyseVideo(input: string, signal: AbortSignal): Promise<number[] | null> {
  const motion = new MotionCollector();
  try {
    await runPipe({
      args: ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'error', ...inputOptions(input), '-i', input,
        '-map', '0:v:0', '-an', '-vf', `fps=${VIDEO_FPS},scale=${VIDEO_W}:${VIDEO_H}:flags=area,format=gray`,
        '-f', 'rawvideo', 'pipe:1'],
      onData: (c) => motion.push(c),
      signal,
    });
  } catch (error) {
    if (error instanceof NoStreamError) return null;
    throw error;
  }
  return motion.finish();
}
