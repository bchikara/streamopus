import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import Brand from '../models/Brand';
import Marker from '../models/Marker';
import { Recording } from '../models/Project';
import { SoundFile } from '../models/SoundFile';
import { DEFAULT_BRAND } from '../utils/brandSchema';
import { normalizeHandles, type SocialHandles } from '../utils/socialHandles';
import { cardWindows, type ClipExtras } from '../utils/clipExtras';
import { clipZoomWords, zoomMoments, type ZoomMoment, type ZoomWord } from '../utils/clipZoom';
import { ASPECTS, type AspectId } from '../utils/platformFormats';
import { cardsAss, type CardBrand } from './clipExtrasGraph';
import { audiogramLevels, LEVELS_PER_SEC } from './audiogramSource';
import { probeMedia } from './media/probe';
import { R2FileManager } from './r2Service';
import { SOUND_KEY_PREFIX } from './soundFiles';
import { KEY_PREFIX } from './setupAssets';
import { workspaceScope } from './workspaceAccess';
import type { EffectiveClip } from './clipAdjustService';
import type { RenderExtras } from './clipRenderService';
import { logger } from '../utils/logger';

/**
 * Everything a clip's extras need before it is cut, gathered once per clip
 * (the brand kit, the music and logo files pulled from storage, whether the
 * take has its own sound, the loudness and the host's marks for auto-zoom),
 * then turned into each shape's RenderExtras.
 */

export interface ClipBrandKit {
  accent: string;
  /** The brand logo's address (/api/setups/assets/<file>), or ''. */
  logo: string;
  handles: SocialHandles;
}

/** The person's newest brand kit in their workspace, or Cue's own colours. */
export async function clipBrandKit(userId: string): Promise<ClipBrandKit> {
  const row = await Brand.findOne((await workspaceScope(userId)).filter).sort({ updatedAt: -1 })
    .select('colors logo handles').lean<{ colors?: { accent?: string }; logo?: string; handles?: unknown }>();
  const accent = row?.colors?.accent && /^#[0-9a-f]{6}$/i.test(row.colors.accent) ? row.colors.accent : DEFAULT_BRAND.colors.accent;
  return { accent, logo: typeof row?.logo === 'string' ? row.logo : '', handles: normalizeHandles(row?.handles) };
}

/** A logo ffmpeg can draw: a stored PNG, JPEG or WebP. */
export function logoKey(logo: string): string | null {
  const m = /^\/api\/setups\/assets\/([\w-]+\.(png|jpe?g|webp))$/i.exec(logo);
  return m ? `${KEY_PREFIX}${m[1]}` : null;
}

/** The host's marks on this take, seconds from its start: the clip's own and every K press. */
export async function takeMarks(recordingId: string, markSec?: number): Promise<number[]> {
  const out = typeof markSec === 'number' ? [markSec] : [];
  const rec = await Recording.findById(recordingId).select('tempRecordingId').lean<{ tempRecordingId?: string }>();
  if (!rec?.tempRecordingId) return out;
  const rows = await Marker.find({ takeId: rec.tempRecordingId }).select('atMs').lean<Array<{ atMs: number }>>();
  for (const r of rows) if (!out.some((m) => Math.abs(m - r.atMs / 1000) < 0.5)) out.push(r.atMs / 1000);
  return out;
}

export interface ExtrasPrep {
  extras: ClipExtras;
  brand: CardBrand;
  musicPath: string | null;
  logoPath: string | null;
  voice: boolean;
  /** Loudness across the cut from its start, LEVELS_PER_SEC a second. */
  levels: number[] | null;
  /** Host marks, SOURCE seconds. */
  marks: number[];
}

interface PrepClip { userId: unknown; recordingId: unknown; markSec?: number }

/** The music file, after checking it is still in the person's library. */
async function musicFile(userId: string, file: string, made: { paths: string[] }): Promise<string> {
  const owned = await SoundFile.exists({ userId, file });
  if (!owned) throw new Error('The music for this clip is no longer in your sound library');
  const local = await R2FileManager.downloadFromR2(`${SOUND_KEY_PREFIX}${file}`);
  made.paths.push(local);
  return local;
}

/** The logo picture; a missing one leaves the end card without it rather than failing the clip. */
async function logoFile(logo: string, made: { paths: string[] }): Promise<string | null> {
  const key = logoKey(logo);
  if (!key) return null;
  try {
    const local = await R2FileManager.downloadFromR2(key);
    made.paths.push(local);
    return local;
  } catch (error) {
    logger.warn('Clip end card logo could not be read', { key, error: (error as Error).message });
    return null;
  }
}

/** Gathers the extras' inputs for one cut; null when it has none. Downloads join `made` for cleanup. */
export async function prepareExtras(clip: PrepClip, cut: EffectiveClip, sourcePath: string, made: { paths: string[] }): Promise<ExtrasPrep | null> {
  if (!cut.extrasKey) return null;
  const e = cut.extras;
  const userId = String(clip.userId);
  const recordingId = String(clip.recordingId);
  const kit = await clipBrandKit(userId);
  const [musicPath, logoPath, probed, levels, marks] = await Promise.all([
    e.music ? musicFile(userId, e.music.file, made) : Promise.resolve(null),
    e.cta?.logo && kit.logo ? logoFile(kit.logo, made) : Promise.resolve(null),
    e.music ? probeMedia(sourcePath) : Promise.resolve(null),
    e.zoom ? audiogramLevels(recordingId, cut.startSec, cut.endSec) : Promise.resolve(null),
    e.zoom ? takeMarks(recordingId, clip.markSec) : Promise.resolve([] as number[]),
  ]);
  const voice = probed ? !probed.ok || probed.probe.hasAudio : true;
  return { extras: e, brand: { accent: kit.accent }, musicPath, logoPath, voice, levels, marks };
}

/** The punch-ins of this cut, clear of the hook and the end card. */
export function cutZoom(prep: Pick<ExtrasPrep, 'extras' | 'levels' | 'marks'>, cut: Pick<EffectiveClip, 'startSec' | 'endSec'>, words: ReadonlyArray<ZoomWord>): ZoomMoment[] {
  if (!prep.extras.zoom) return [];
  const lengthSec = cut.endSec - cut.startSec;
  const win = cardWindows(lengthSec, prep.extras);
  return zoomMoments({
    words: clipZoomWords(words, cut.startSec, cut.endSec), lengthSec,
    levels: prep.levels, levelsPerSec: LEVELS_PER_SEC,
    marks: prep.marks.map((m) => m - cut.startSec).filter((m) => m >= 0 && m <= lengthSec),
    avoid: [win.hook, win.cta].filter((w): w is [number, number] => Boolean(w)),
  });
}

/** One shape's extras: the zoom, its cards file (written to the captions' folder), the logo and music. */
export function shapeExtras(prep: ExtrasPrep, cut: EffectiveClip, aspect: AspectId, words: ReadonlyArray<ZoomWord>, made: { paths: string[] }): RenderExtras {
  const lengthSec = cut.endSec - cut.startSec;
  const out: RenderExtras = { voice: prep.voice };
  const zoom = cutZoom(prep, cut, words);
  if (zoom.length) out.zoom = zoom;
  const ass = cardsAss(prep.extras, ASPECTS[aspect], prep.brand, lengthSec);
  if (ass) {
    const dir = path.join(os.tmpdir(), 'cue-clips');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `cards_${uuidv4()}_${aspect.replace(':', 'x')}.ass`);
    fs.writeFileSync(file, ass, 'utf8');
    made.paths.push(file);
    out.cardsPath = file;
  }
  const win = cardWindows(lengthSec, prep.extras);
  if (prep.logoPath && win.cta) out.logo = { path: prep.logoPath, fromSec: win.cta[0] };
  if (prep.musicPath && prep.extras.music) out.music = { path: prep.musicPath, level: prep.extras.music.level, duck: prep.extras.music.duck };
  return out;
}
