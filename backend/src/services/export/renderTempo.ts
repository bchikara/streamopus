import fs from 'fs';
import { runFfmpeg } from './ffmpegRun';
import { SAMPLE_RATE } from './planTimeline';
import { atempoChain } from './timing';
import type { SliceCut } from './planAudio';

/**
 * The sound of clips played at another speed, for renderAudio.ts slicePerson. While a person's file is decoded,
 * each sped-up or slowed stretch is written to a raw file of its own (its source samples, `srcSamples` long);
 * after the pass each one goes through ffmpeg atempo, which changes the tempo and keeps the pitch (a voice
 * still sounds like itself, as with iMovie's Preserve Pitch), is held to exactly the stretch's length in the
 * edit, and is written in its place. Reversed clips and freeze frames have no sound and never come here.
 */

const BYTES = 2;

export interface TempoSink { fd: fs.promises.FileHandle; path: string }

async function writeAt(fd: fs.promises.FileHandle, data: Buffer, position: number): Promise<void> {
  let written = 0;
  while (written < data.length) {
    const { bytesWritten } = await fd.write(data, written, data.length - written, position + written);
    written += bytesWritten;
  }
}

/** Copies up to `length` bytes of a file into `fd` at `position`, a block at a time (a long stretch never sits in memory whole). */
async function copyInto(file: string, fd: fs.promises.FileHandle, position: number, length: number): Promise<void> {
  const src = await fs.promises.open(file, 'r');
  const block = Buffer.alloc(4 * 1024 * 1024);
  try {
    for (let done = 0; done < length;) {
      const { bytesRead } = await src.read(block, 0, Math.min(block.length, length - done), done);
      if (bytesRead <= 0) break;
      await writeAt(fd, block.subarray(0, bytesRead), position + done);
      done += bytesRead;
    }
  } finally {
    await src.close();
  }
}

export const isTempo =(c: SliceCut): boolean => typeof c.speed === 'number' && c.speed !== 1 && typeof c.srcSamples === 'number';

/** A raw file per sped cut, in the cut list's order (null for the others). */
export async function openTempo(cuts: SliceCut[], outPath: string): Promise<Array<TempoSink | null>> {
  return Promise.all(cuts.map(async (c, i) => {
    if (!isTempo(c)) return null;
    const path = `${outPath}.tempo${i}`;
    return { fd: await fs.promises.open(path, 'w+'), path };
  }));
}

/** Writes part of a stretch's source sound into its own file, at `offset` bytes into the stretch. */
export const toSink = (sink: TempoSink, data: Buffer, offset: number): Promise<void> => writeAt(sink.fd, data, offset);

/** Turns each sped stretch's source sound into its edited length and writes it into the person's file. Removes the raw files. */
export async function finishTempo(cuts: SliceCut[], sinks: Array<TempoSink | null>, fd: fs.promises.FileHandle, channels: number, ctx: { signal: AbortSignal; workDir: string }): Promise<void> {
  const frame = BYTES * channels;
  try {
    for (let i = 0; i < cuts.length; i++) {
      const sink = sinks[i];
      const c = cuts[i];
      if (!sink || !isTempo(c)) continue;
      await sink.fd.truncate((c.srcSamples as number) * frame);
      await sink.fd.close();
      const out = `${sink.path}.out`;
      const chain = [...atempoChain(c.speed as number), `apad=whole_len=${c.samples}`, `atrim=end_sample=${c.samples}`].join(',');
      await runFfmpeg([
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), '-i', sink.path,
        '-af', chain, '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), out,
      ], ctx);
      await copyInto(out, fd, c.destSample * frame, c.samples * frame);
      fs.rmSync(out, { force: true });
      fs.rmSync(sink.path, { force: true });
    }
  } finally {
    for (const s of sinks) if (s) { await s.fd.close().catch(() => undefined); fs.rmSync(s.path, { force: true }); fs.rmSync(`${s.path}.out`, { force: true }); }
  }
}
