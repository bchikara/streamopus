import { createHash, randomBytes } from 'crypto';
import mongoose from 'mongoose';
import Brand from '../../models/Brand';
import type { ISetup } from '../../models/Setup';
import { PackTakedown, ShowPack, ShowPackVersion, type IShowPack, type IShowPackVersion, type PackFileRow, type PackScanResult } from '../../models/ShowPack';
import { sanitizeScenes, type Scene } from '../../utils/sceneSchema';
import { sanitizeBrand } from '../../utils/brandSchema';
import type { PackFileKind } from '../../utils/packFiles';
import { BUILD_SLOTS, BUILD_SLOT_NAME, assembleBuild, buildBrand, buildManifest, buildPalettes, buildSceneProblem, mediaOf, nextVersion, rewriteMedia, type BuildSlot, type BuildStinger } from '../../utils/packBuild';
import { readBuildAsk, slugFor, type BuildAsk } from '../../utils/packBuildRequest';
import { MAX_PACKS_PER_WORKSPACE, MAX_VERSIONS_PER_PACK, isDuplicate } from './importPack';
import { gatherMedia, storeFresh, storageIo, type BuildIo } from './buildMedia';
import { takenDown } from './takedown';
import { newerVersion } from '../../utils/packRestyle';
import { forgetKeys } from './packStore';

/**
 * "Save as pack" from the scene editor (docs/THEME_PACKS.md 13): the
 * setup's own saved scenes for the five slots, never scenes from the request,
 * become a private, code-free workspace pack (or its next version). Each
 * scene is cleaned and checked (utils/packBuild.ts), its files copied into
 * the pack (services/packs/buildMedia.ts), its layers tagged here, and the
 * version is stored active with a fresh key. Setups made from an earlier
 * version keep it until "Update to x.y.z" (the Look tab's server-built update).
 * The caller has checked that the person may edit the setup and that the
 * setup lives in the workspace the pack goes to.
 */

type Id = mongoose.Types.ObjectId;
export type BuildResult = { ok: true; pack: IShowPack; version: IShowPackVersion; isNew: boolean } | { ok: false; status: number; message: string };
const refuse = (status: number, message: string): BuildResult => ({ ok: false, status, message });

/** The setup scene each slot uses: the one asked for, else the one tagged with that slot, else the one with the slot's name. */
export function pickSlots(scenes: Scene[], asked: Partial<Record<BuildSlot, string>>): Record<BuildSlot, Scene> | string {
  const out: Partial<Record<BuildSlot, Scene>> = {};
  const used = new Set<string>();
  for (const slot of BUILD_SLOTS) {
    const s = scenes.find((x) => x.id === asked[slot]) ?? scenes.find((x) => x.pack?.slot === slot && !used.has(x.id)) ?? scenes.find((x) => x.name.toLowerCase() === BUILD_SLOT_NAME[slot].toLowerCase() && !used.has(x.id));
    if (!s) return `Pick a scene for ${BUILD_SLOT_NAME[slot]}.`;
    if (used.has(s.id)) return `"${s.name}" is picked for two screens. Each screen needs its own scene.`;
    used.add(s.id);
    out[slot] = s;
  }
  return out as Record<BuildSlot, Scene>;
}

interface Target { pack: IShowPack | null; slug: string; version: string }

async function nextOf(pack: IShowPack): Promise<Target | BuildResult> {
  if (pack.kind !== 'built') return refuse(409, 'That pack was imported. Save this as a new pack instead.');
  if (pack.status !== 'active') return refuse(403, 'An owner or admin turned this pack off. Save this as a new pack instead.');
  const versions = await ShowPackVersion.find({ packId: pack._id, status: { $ne: 'pending' } }).sort({ seq: -1 }).select('version').lean<Array<{ version: string }>>();
  if (versions.length >= MAX_VERSIONS_PER_PACK) return refuse(409, `A pack keeps up to ${MAX_VERSIONS_PER_PACK} versions. Save this as a new pack instead.`);
  // Next after the highest version the pack holds (an imported copy may hold a higher one than the newest save), so no number repeats.
  const highest = versions.reduce<string | null>((top, v) => (!top || newerVersion(v.version, top) ? v.version : top), null);
  return { pack, slug: pack.slug, version: nextVersion(highest) };
}

/** The pack this save goes to: the next version of one made in the builder, or a new pack with a fresh id. */
async function targetOf(ws: Id, ask: BuildAsk): Promise<Target | BuildResult> {
  if (ask.packId) {
    const pack = await ShowPack.findOne({ _id: ask.packId, workspaceId: ws });
    return pack ? nextOf(pack) : refuse(404, 'That pack was not found in this workspace.');
  }
  const slugs = (await ShowPack.find({ workspaceId: ws }).select('slug').lean<Array<{ slug: string }>>()).map((p) => p.slug);
  if (slugs.length >= MAX_PACKS_PER_WORKSPACE) return refuse(409, `A workspace holds up to ${MAX_PACKS_PER_WORKSPACE} packs. Remove one first.`);
  // A slug an owner or admin took down stays taken, so a new pack never lands on it.
  const down = (await PackTakedown.find({ workspaceId: ws }).select('slug').lean<Array<{ slug: string }>>()).map((p) => p.slug);
  return { pack: null, slug: slugFor(ask.name, new Set([...slugs, ...down])), version: '1.0.0' };
}

/** The stinger: one of Cue's drawn ones, or the video the creator uploaded (now a file of the pack). */
function stingerOf(ask: BuildAsk, map: Map<string, string>, rows: PackFileRow[], key: string): BuildStinger | string {
  if ('art' in ask.stinger) return { art: ask.stinger.art, ms: ask.stinger.ms, cutAt: ask.stinger.cutAt };
  const file = (map.get(ask.stinger.src) ?? '').slice(`@pack/${key}/`.length);
  if (rows.find((r) => r.path === file)?.kind !== 'video') return 'The stinger has to be a video (MP4 or WebM).';
  return { file, ms: ask.stinger.ms, cutAt: ask.stinger.cutAt };
}

function scanOf(rows: PackFileRow[]): PackScanResult {
  const counts: Record<PackFileKind, number> = { image: 0, video: 0, font: 0, audio: 0, code: 0 };
  for (const r of rows) counts[r.kind]++;
  return { warnings: [], dropped: [], counts, bytes: rows.reduce((n, r) => n + r.bytes, 0), files: rows.length, webgl: false };
}

/** The scenes checked, their files gathered, and the build assembled; nothing stored yet. */
async function prepare(setup: ISetup, ws: Id, ask: BuildAsk, t: Target, key: string, io: BuildIo) {
  const cleaned = sanitizeScenes(Array.isArray(setup.scenes) ? setup.scenes : []);
  if (typeof cleaned === 'string') return cleaned;
  const bySlot = pickSlots(cleaned, ask.slots);
  if (typeof bySlot === 'string') return bySlot;
  for (const s of Object.values(bySlot)) { const p = buildSceneProblem(s); if (p) return p; }
  const g = await gatherMedia(mediaOf(Object.values(bySlot), 'src' in ask.stinger ? [ask.stinger.src] : []), ws, key, io);
  if (!g.ok) return g.message;
  const stinger = stingerOf(ask, g.map, g.rows, key);
  if (typeof stinger === 'string') return stinger;
  const scenes = rewriteMedia(BUILD_SLOTS.map((s) => bySlot[s]), g.map);
  const doc = setup.brandId ? await Brand.findById(setup.brandId).lean() : null;
  const build = assembleBuild({
    slug: t.slug, version: t.version, key, stinger, base: ask.base, category: ask.category, mood: ask.mood,
    bySlot: Object.fromEntries(BUILD_SLOTS.map((s, i) => [s, scenes[i]])) as Record<BuildSlot, Scene>,
    brand: buildBrand(doc ? sanitizeBrand(doc) : null, { name: ask.name, colors: ask.colors, fonts: ask.fonts, style: ask.style }, t.slug),
    palettes: buildPalettes(ask.palettes), fields: ask.fields, presets: ask.presets,
  });
  return typeof build === 'string' ? build : { build, g };
}

/**
 * The content's own hash: the five scenes and the stinger with the version key,
 * pack id and version left out, so a takedown (which keeps this hash) also stops
 * the same scenes saved again under another name or as a new pack.
 */
export function contentHash(build: { scenes: unknown; stinger: unknown }, key: string, slug: string, version: string): string {
  const text = JSON.stringify({ scenes: build.scenes, stinger: build.stinger }).split(key).join('').split(`"${slug}"`).join('""').split(`"${version}"`).join('""');
  return createHash('sha256').update(text).digest('hex');
}

async function packRow(t: Target, ws: Id, userId: string, name: string, setupId: Id): Promise<IShowPack | null> {
  if (t.pack) { t.pack.name = name; t.pack.sourceSetupId = setupId; await t.pack.save(); return t.pack; }
  try {
    return await ShowPack.create({ workspaceId: ws, userId, slug: t.slug, name, kind: 'built', sourceSetupId: setupId });
  } catch { return null; }
}

export async function savePackFromSetup(i: { setup: ISetup; userId: string; ws: Id; body: unknown; io?: BuildIo }): Promise<BuildResult> {
  const io = i.io ?? storageIo;
  const ask = readBuildAsk(i.body);
  if (typeof ask === 'string') return refuse(400, ask);
  const t = await targetOf(i.ws, ask);
  if ('ok' in t) return t;
  const key = randomBytes(16).toString('hex');
  const ready = await prepare(i.setup, i.ws, ask, t, key, io);
  if (typeof ready === 'string') return refuse(400, ready);
  const manifest = buildManifest({ slug: t.slug, name: ask.name, version: t.version, build: ready.build });
  const archiveSha256 = contentHash(ready.build, key, t.slug, t.version);
  if (await takenDown(i.ws, t.slug, archiveSha256)) return refuse(403, 'An owner or admin turned this pack off in this workspace. Ask them to clear it first.');
  await storeFresh(i.ws, ready.g.fresh, io);
  const pack = await packRow(t, i.ws, i.userId, ask.name, i.setup._id as Id);
  if (!pack) return refuse(409, 'Could not save the pack. Try again.');
  const top = await ShowPackVersion.findOne({ packId: pack._id }).sort({ seq: -1 }).select('seq').lean<{ seq: number }>();
  // Two saves at the same instant pick the same number: the unique indexes keep one, the other is asked to try again.
  const version = await ShowPackVersion.create({
    packId: pack._id, workspaceId: i.ws, userId: i.userId, seq: (top?.seq ?? 0) + 1, version: t.version, key, status: 'active',
    manifest, files: ready.g.rows, archiveSha256, scan: scanOf(ready.g.rows),
  }).catch((e: unknown) => { if (isDuplicate(e)) return null; throw e; });
  if (!version) return refuse(409, 'This pack was saved at the same moment from elsewhere. Try again.');
  await ShowPack.updateOne({ _id: pack._id }, { $max: { latestSeq: version.seq } });
  forgetKeys([key]);
  return { ok: true, pack, version, isNew: !t.pack };
}
