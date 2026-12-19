import { coarseLag, compose, envelope, invert, measurePair, type Mapping, type PairResult, type SoundReader } from './syncMath';

/**
 * Several files of one moment placed on one timeline. Files that never heard
 * each other (two remote guests, each on their own mic) can still be placed
 * through a third that heard both (the call recording): every pair is
 * compared coarsely, the clearest matches are measured finely and joined
 * into a tree (strongest first, as long as the fine checks agree), and every
 * file is placed through its path to the file most others matched.
 *
 * Then the take is built the way studio takes are: every file padded at the
 * front so they all start at the take's 0 (no file is ever trimmed).
 */

export interface SyncInput { id: string; reader: SoundReader; env?: Float64Array }
export interface Placement {
  id: string;
  found: boolean;
  /** Seconds on the reference file's timeline where this file's 0 falls; rate factor for drift. */
  map: Mapping;
  driftPpm: number;
  confidence: number;
  /** The file it was matched with (the reference has none). */
  via?: string;
  reason?: string;
}
export interface SyncResult { reference: string; placements: Placement[] }

interface Edge { i: number; j: number; coarse: PairResult['coarse'] }

function find(parent: number[], x: number): number { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }

/** Places every file; one that matches nothing is reported not found and left at 0. */
export function syncFiles(files: SyncInput[]): SyncResult {
  const envs = files.map((f) => f.env ?? envelope(f.reader));
  const edges: Edge[] = [];
  for (let i = 0; i < files.length; i++) for (let j = i + 1; j < files.length; j++) edges.push({ i, j, coarse: coarseLag(envs[i], envs[j]) });
  edges.sort((x, y) => y.coarse.psr - x.coarse.psr);

  const parent = files.map((_, i) => i);
  const links: Array<{ i: number; j: number; r: PairResult }> = [];
  for (const e of edges) {
    if (find(parent, e.i) === find(parent, e.j)) continue;
    const r = measurePair(files[e.i].reader, files[e.j].reader, { a: envs[e.i], b: envs[e.j] }, e.coarse);
    if (!r.found) continue;
    parent[find(parent, e.i)] = find(parent, e.j);
    links.push({ i: e.i, j: e.j, r });
  }

  // The reference: in the biggest group, the file with the most matches, then the longest.
  const degree = files.map((_, i) => links.filter((l) => l.i === i || l.j === i).length);
  const size = files.map((_, i) => files.filter((__, j) => find(parent, j) === find(parent, i)).length);
  const len = (i: number) => files[i].reader.length / files[i].reader.rate;
  let root = 0;
  for (let i = 1; i < files.length; i++) {
    const better = size[i] > size[root] || (size[i] === size[root] && (degree[i] > degree[root] || (degree[i] === degree[root] && len(i) > len(root))));
    if (better) root = i;
  }

  const placed = new Map<number, Placement>();
  placed.set(root, { id: files[root].id, found: true, map: { start: 0, k: 1 }, driftPpm: 0, confidence: 1 });
  const queue = [root];
  while (queue.length) {
    const u = queue.shift() as number;
    const pu = placed.get(u) as Placement;
    for (const l of links) {
      const v = l.i === u ? l.j : l.j === u ? l.i : -1;
      if (v < 0 || placed.has(v)) continue;
      // l.r.map places j on i; turn it round when u is j.
      const step = l.i === u ? l.r.map : invert(l.r.map);
      const map = compose(pu.map, step);
      placed.set(v, { id: files[v].id, found: true, map, driftPpm: Math.round((map.k - 1) * 1e7) / 10, confidence: Math.min(pu.confidence, l.r.confidence), via: files[u].id });
      queue.push(v);
    }
  }
  const placements = files.map((f, i) => placed.get(i) ?? { id: f.id, found: false, map: { start: 0, k: 1 }, driftPpm: 0, confidence: 0, reason: 'No shared sound with the other files' });
  return { reference: files[root].id, placements };
}

/** Drift smaller than this over the whole file is left alone (well under one audio frame). */
export const DRIFT_IGNORE_SEC = 0.001;

export interface AlignInput { id: string; durationSec: number; map: Mapping; nudgeSec?: number }
export interface AlignedFile {
  id: string;
  /** Seconds of silence (and black) put before the file. */
  padSec: number;
  /** Rate factor applied (1 = none): the file's length becomes durationSec * k. */
  k: number;
  /** Where it ends on the take. */
  endSec: number;
}

/**
 * Each file's place on the take: everything shifted so the earliest file
 * starts at 0, every other file padded by its distance from it. Nudges move a
 * file by hand on top of the measured place.
 */
export function alignPlan(files: AlignInput[], durationSec?: number): { files: AlignedFile[]; durationSec: number } {
  const starts = files.map((f) => f.map.start + (f.nudgeSec ?? 0));
  const origin = Math.min(...starts);
  const out = files.map((f, i) => {
    const k = Math.abs(f.map.k - 1) * f.durationSec > DRIFT_IGNORE_SEC ? f.map.k : 1;
    const padSec = Math.round((starts[i] - origin) * 1e6) / 1e6;
    return { id: f.id, padSec, k, endSec: padSec + f.durationSec * k };
  });
  return { files: out, durationSec: durationSec ?? Math.max(0, ...out.map((f) => f.endSec)) };
}

/** Whole samples of padding at `rate`: what the audio filter is given, so the shift is exact. */
export const padSamples = (padSec: number, rate: number): number => Math.max(0, Math.round(padSec * rate));
