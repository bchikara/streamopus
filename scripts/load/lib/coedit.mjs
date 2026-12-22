// Helpers for coedit.mjs (many people in one edit): the seeded team, edit and
// take, the editor's own cut and merge (frontend lib/edit/merge.ts, bundled as
// is), range maths for the final check, and server CPU/memory sampling.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { checkAddress } from './guard.mjs';
import { KIT_DIR, strEnv } from './runner.mjs';

/** @typedef {{ id: string, start: number, end: number } & Record<string, unknown>} Clip */
/** @typedef {{ clips: Clip[] } & Record<string, unknown>} Doc */
/** @typedef {{ from: number, to: number }} Range */
/** @typedef {{ merge3: (base: Doc, kept: Doc, incoming: Doc) => { doc: Doc, conflicts: string[], overlaps: Range[] } }} MergeModule */

/** Seconds of the seeded take (room for 1,800 cut slots of 2 s). */
export const TAKE_SEC = 3600;
/** Words in the seeded transcript. */
export const WORDS = 2000;

/** The slot-th cut: one second, never touching another slot's. */
export const slotRange = (/** @type {number} */ slot) => ({ from: slot * 2 + 0.5, to: slot * 2 + 1.5 });

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000;

/**
 * The document with `cut` removed from every clip that plays it (what a delete in the editor stores).
 * @param {Doc} doc
 * @param {Range} cut
 * @param {string} tag unique per cut, for the new clip ids
 * @returns {Doc}
 */
export function cutOut(doc, cut, tag) {
  /** @type {Clip[]} */
  const clips = [];
  for (const c of doc.clips) {
    if (cut.to <= c.start || cut.from >= c.end) { clips.push(c); continue; }
    if (cut.from - c.start > 0.05) clips.push({ ...c, end: r3(cut.from) });
    if (c.end - cut.to > 0.05) clips.push({ ...c, id: `${c.id.slice(0, 20)}-${tag}`, start: r3(cut.to) });
  }
  return { ...doc, clips };
}

/**
 * The stretches the clips keep, sorted and joined.
 * @param {Clip[]} clips
 * @returns {Range[]}
 */
export function coverage(clips) {
  const list = clips.filter((c) => typeof c.hold !== 'number' && c.repeat !== true).map((c) => ({ from: c.start, to: c.end })).sort((a, b) => a.from - b.from);
  /** @type {Range[]} */
  const out = [];
  for (const r of list) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to + 0.0005) last.to = Math.max(last.to, r.to); else out.push({ ...r });
  }
  return out;
}

/**
 * Checks the stored clips against every cut that was saved: each cut is gone
 * (`lost` lists any still played) and nothing else is (`extra` seconds missing beyond the cuts).
 * @param {Clip[]} clips
 * @param {Range[]} cuts
 */
export function checkCuts(clips, cuts) {
  const kept = coverage(clips);
  const overlap = (/** @type {Range} */ a, /** @type {Range} */ b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));
  const lost = cuts.filter((c) => kept.some((k) => overlap(k, c) > 0.01));
  const keptSec = kept.reduce((s, k) => s + (k.to - k.from), 0);
  const cutSec = cuts.reduce((s, c) => s + (c.to - c.from), 0);
  return { lost, extra: r3(TAKE_SEC - cutSec - keptSec) };
}

/** The first edit document of the seeded take (the shape services/__checks__/coedit-db.check.ts stores). */
export const baseDoc = () => ({ v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: TAKE_SEC }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } });

/**
 * The editor's merge, bundled from the frontend source with esbuild (in the repo's node_modules) so this
 * script merges exactly as the browser does.
 * @param {string} dir where the bundle goes
 * @returns {Promise<MergeModule>}
 */
export async function loadMerge(dir) {
  const req = createRequire(path.join(KIT_DIR, '..', '..', 'package.json'));
  /** @type {{ buildSync: (o: Record<string, unknown>) => unknown }} */
  const esbuild = req('esbuild');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'coedit-merge.mjs');
  esbuild.buildSync({ entryPoints: [path.join(KIT_DIR, '..', '..', 'frontend', 'lib', 'edit', 'merge.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
  return /** @type {MergeModule} */ (await import(out));
}

/**
 * @typedef {object} Seeded
 * @property {string} workspaceId
 * @property {string} projectId
 * @property {string} recordingId
 * @property {() => Promise<string>} newEdit a fresh edit of the take, at rev 1
 * @property {(editId: string) => Promise<Doc | null>} storedDoc
 * @property {() => Promise<void>} remove
 */

/**
 * The team, show, take and transcript, written straight into the test database
 * (LOAD_MONGO_URI, same guard as the sign-up verification): uploading a real take
 * is not what this test measures. The first user owns the workspace; the others are editors.
 * @param {string[]} userIds
 * @returns {Promise<Seeded>}
 */
export async function seedTeam(userIds) {
  const uri = strEnv('LOAD_MONGO_URI');
  const ok = checkAddress(uri, process.env, { name: 'LOAD_MONGO_URI', protocols: ['mongodb:', 'mongodb+srv:'] });
  if (!ok.ok) throw new Error(ok.reason);
  const req = createRequire(path.join(KIT_DIR, '..', '..', 'backend', 'package.json'));
  const { MongoClient, ObjectId } = req('mongodb');
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  const id = () => new ObjectId();
  const [ws, project, recording] = [id(), id(), id()];
  const owner = new ObjectId(userIds[0]);
  await db.collection('workspaces').insertOne({ _id: ws, name: 'Load team', ownerId: owner, members: userIds.map((u, i) => ({ userId: new ObjectId(u), role: i === 0 ? 'owner' : 'editor' })), createdAt: new Date(), updatedAt: new Date() });
  await db.collection('projects').insertOne({ _id: project, userId: owner, workspaceId: ws, name: 'Load show', createdAt: new Date(), updatedAt: new Date() });
  await db.collection('recordings').insertOne({ _id: recording, projectId: project, userId: owner, name: 'Load take', status: 'ready', duration: TAKE_SEC, audioOnly: true, createdAt: new Date() });
  const words = Array.from({ length: WORDS }, (_, i) => ({ start: i * 1.5, end: i * 1.5 + 1, text: `w${i}` }));
  await db.collection('transcripts').insertOne({ recordingId: recording, language: 'en', words, fullText: words.map((w) => w.text).join(' '), duration: TAKE_SEC, translations: [], speakers: [], status: 'completed' });
  /** @type {unknown[]} */
  const edits = [];
  return {
    workspaceId: String(ws), projectId: String(project), recordingId: String(recording),
    async newEdit() {
      const e = id();
      edits.push(e);
      await db.collection('edits').insertOne({ _id: e, projectId: project, recordingId: recording, userId: owner, name: `Load edit ${edits.length}`, timeline: baseDoc(), rev: 1, duration: TAKE_SEC, createdAt: new Date(), updatedAt: new Date() });
      return String(e);
    },
    async storedDoc(editId) {
      const row = await db.collection('edits').findOne({ _id: new ObjectId(editId) });
      return row ? /** @type {Doc} */ (row.timeline) : null;
    },
    async remove() {
      await db.collection('edits').deleteMany({ _id: { $in: edits } });
      for (const c of ['editsavelogs', 'editversions']) await db.collection(c).deleteMany({ editId: { $in: edits } }).catch(() => undefined);
      await db.collection('transcripts').deleteMany({ recordingId: recording });
      await db.collection('recordings').deleteMany({ _id: recording });
      await db.collection('projects').deleteMany({ _id: project });
      await db.collection('workspaces').deleteMany({ _id: ws });
      await client.close();
    },
  };
}

/**
 * Cumulative CPU seconds and resident memory (MB) of one process and its children (macOS and Linux `ps`).
 * @param {number} pid
 * @returns {{ cpuSec: number, rssMb: number } | null}
 */
export function processUse(pid) {
  try {
    const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,time=,rss='], { encoding: 'utf8' });
    /** @type {Map<number, { ppid: number, cpu: number, rss: number }>} */
    const rows = new Map();
    for (const line of out.trim().split('\n')) {
      const [p, pp, time, rss] = line.trim().split(/\s+/);
      rows.set(Number(p), { ppid: Number(pp), cpu: cpuSeconds(time), rss: Number(rss) });
    }
    if (!rows.has(pid)) return null;
    const tree = new Set([pid]);
    for (let grew = true; grew;) { grew = false; for (const [p, r] of rows) if (!tree.has(p) && tree.has(r.ppid)) { tree.add(p); grew = true; } }
    let cpuSec = 0, rss = 0;
    for (const p of tree) { const r = rows.get(p); if (r) { cpuSec += r.cpu; rss += r.rss; } }
    return { cpuSec, rssMb: Math.round(rss / 1024) };
  } catch {
    return null;
  }
}

/** `ps` time ([dd-]hh:mm:ss or mm:ss.cc) as seconds. @param {string} t */
function cpuSeconds(t) {
  const [days, rest] = t.includes('-') ? t.split('-') : ['0', t];
  return rest.split(':').map(Number).reduce((s, v) => s * 60 + v, 0) + Number(days) * 86400;
}

/**
 * Samples named processes (LOAD_PIDS "api:123,mongo:456") once a second while a step runs.
 * `stop()` gives each one's average CPU (% of one core) and peak memory over the step.
 */
export function watchProcesses() {
  const pids = strEnv('LOAD_PIDS').split(',').map((s) => s.split(':')).filter(([n, p]) => n && Number(p) > 0).map(([n, p]) => ({ name: n, pid: Number(p) }));
  const t0 = performance.now();
  const first = pids.map((p) => processUse(p.pid));
  /** @type {number[]} */
  const peak = first.map((u) => u?.rssMb ?? 0);
  const timer = setInterval(() => { pids.forEach((p, i) => { const u = processUse(p.pid); if (u) peak[i] = Math.max(peak[i], u.rssMb); }); }, 1000);
  return {
    stop() {
      clearInterval(timer);
      const wall = (performance.now() - t0) / 1000;
      return pids.map((p, i) => {
        const end = processUse(p.pid);
        const a = first[i];
        const cpuSec = a && end ? Math.round((end.cpuSec - a.cpuSec) * 100) / 100 : null;
        return { name: p.name, cpuSec, cpuPct: cpuSec !== null && wall > 0 ? Math.round((cpuSec / wall) * 100) : null, rssMb: Math.max(peak[i], end?.rssMb ?? 0) };
      });
    },
  };
}
