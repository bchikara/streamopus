import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { Clip } from '../models/Clip';
import Marker from '../models/Marker';
import { markerFilterOf } from './markerScope';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import { Transcript, type ISpeakerEntry, type ITranscriptWord } from '../models/Transcript';
import User from '../models/User';
import Brand from '../models/Brand';
import { buildSentences } from './chapterText';
import { resolveLabels } from './clipFollowPlan';
import { imageKey } from './audiogramSource';
import { ownAvatarKey } from '../controllers/avatarController';
import { R2FileManager } from './r2Service';
import { canInProject, workspaceScope } from './workspaceAccess';
import { quoteWorkDir } from './quoteRenderService';
import { tilePhotoOf } from '../utils/tilePhoto';
import { DEFAULT_QUOTE_STYLE, readableOn, sanitizeQuoteStyle, type QuoteStyle } from '../utils/quoteCard';
import type { QuoteHints, QuoteSentenceIn } from '../utils/quoteScore';
import { logger } from '../utils/logger';

/**
 * What a quote card is made from: the take's sentences (with speaker names
 * and confidence), the hints that lift a line (host marks, clip candidates),
 * the brand kit and show, and the pictures (the speaker's profile photo, the
 * show cover, the brand logo) pulled to local files for ffmpeg.
 */

export interface TakeRef { _id: unknown; projectId: unknown; tempRecordingId?: string; duration?: number }

/** The take, when the person may edit its show. */
export async function editableTake(recordingId: string, userId: string): Promise<TakeRef | null> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return null;
  const rec = await Recording.findById(recordingId).select('projectId tempRecordingId duration').lean<TakeRef>();
  if (!rec) return null;
  return (await canInProject(userId, rec.projectId, 'edit')) ? rec : null;
}

const nameOf = (label: string | undefined, speakers: ISpeakerEntry[]): string => {
  if (!label) return '';
  const name = speakers.find((s) => s.id === label)?.name ?? label;
  return /^speaker[_ ]?\d+$/i.test(name) ? '' : name;
};

export interface TakeLines { sentences: QuoteSentenceIn[]; words: ITranscriptWord[] }

/** Every sentence of the take, with who said it (as named) and how sure speech-to-text was. */
export async function takeLines(recordingId: string): Promise<TakeLines> {
  const t = await Transcript.findOne({ recordingId }).select('words speakers').lean<{ words?: ITranscriptWord[]; speakers?: ISpeakerEntry[] }>();
  const speakers = t?.speakers ?? [];
  const words = resolveLabels((t?.words ?? []).filter((w) => w.text && w.end > w.start), speakers);
  const sentences = buildSentences(words).map((s) => {
    const inside = words.filter((w) => w.start >= s.startSec && w.end <= s.endSec && typeof w.confidence === 'number');
    const confidence = inside.length ? inside.reduce((n, w) => n + (w.confidence ?? 0), 0) / inside.length : undefined;
    return { startSec: s.startSec, endSec: s.endSec, text: s.text, speaker: nameOf(s.speaker, speakers), ...(confidence !== undefined ? { confidence } : {}) };
  });
  return { sentences, words };
}

/** Host marks and the take's clip candidates (skipped ones and audiograms left out). */
export async function takeHints(take: TakeRef): Promise<QuoteHints> {
  const [marks, clips] = await Promise.all([
    // This take's own marks only (services/markerScope.ts).
    markerFilterOf(take._id).then((f) => (f ? Marker.find(f).select('atMs').lean<Array<{ atMs: number }>>() : [])),
    Clip.find({ recordingId: take._id, status: { $ne: 'discarded' }, kind: { $ne: 'audiogram' } }).select('startSec endSec score').lean<Array<{ startSec: number; endSec: number; score: number }>>(),
  ]);
  return { marks: marks.map((m) => m.atMs / 1000), clips };
}

/** When each word of [startSec, endSec) is said, seconds from `startSec`. */
export function wordTimes(words: readonly ITranscriptWord[], startSec: number, endSec: number): Array<{ start: number; end: number }> {
  return words.filter((w) => (w.start + w.end) / 2 >= startSec && (w.start + w.end) / 2 < endSec)
    .map((w) => ({ start: Math.max(0, w.start - startSec), end: Math.max(0, w.end - startSec) }));
}

export interface QuoteDefaults {
  style: QuoteStyle;
  show: string;
  /** Pictures that can be used: the show cover and the brand logo exist (a speaker photo is looked up per line). */
  cover: boolean;
  logo: boolean;
  brand: { background: string; accent: string; text: string; font: string } | null;
}

type BrandRow = { colors?: { background?: string; accent?: string; text?: string }; fonts?: { heading?: string }; logo?: string };

async function brandOf(userId: string): Promise<BrandRow | null> {
  return Brand.findOne((await workspaceScope(userId)).filter).sort({ updatedAt: -1 }).select('colors fonts logo').lean<BrandRow>();
}

/** The look a new card starts with: the brand kit's colours, heading font and logo, the show's name. */
export async function quoteDefaults(userId: string, take: TakeRef): Promise<QuoteDefaults> {
  const [project, brand] = await Promise.all([
    Project.findById(take.projectId).select('name thumbnail').lean<{ name?: string; thumbnail?: string }>(),
    brandOf(userId),
  ]);
  const bg = brand?.colors?.background ?? DEFAULT_QUOTE_STYLE.background;
  const style = sanitizeQuoteStyle({
    background: bg, accent: brand?.colors?.accent, text: readableOn(/^#[0-9a-f]{6}$/i.test(bg) ? bg : DEFAULT_QUOTE_STYLE.background),
    font: brand?.fonts?.heading, logo: Boolean(brand?.logo && imageKey(brand.logo)),
  });
  return {
    style, show: project?.name ?? '',
    cover: Boolean(project?.thumbnail && imageKey(project.thumbnail)),
    logo: Boolean(brand?.logo && imageKey(brand.logo)),
    brand: brand ? { background: style.background, accent: style.accent, text: style.text, font: style.font } : null,
  };
}

/** The profile photo address of the person named `speaker` in this take, or null. */
export async function speakerPhoto(take: TakeRef, speaker: string): Promise<string | null> {
  if (!speaker) return null;
  const ids = (await Track.distinct('participantId', { recordingId: take._id })).map(String).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return null;
  const people = await User.find({ _id: { $in: ids } }).select('name picture').lean<Array<{ name?: string; picture?: string }>>();
  const first = (n?: string): string => (n ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  const match = people.find((p) => p.name === speaker) ?? people.find((p) => first(p.name) === first(speaker) && first(speaker));
  return tilePhotoOf(match?.picture);
}

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { file: string; at: number }>();
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

async function fetchPublicPhoto(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!res.ok) throw new Error(`photo answered ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!/^image\/(png|jpeg|webp)/.test(type)) throw new Error('photo is not a picture');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_PHOTO_BYTES) throw new Error('photo too large');
  const file = path.join(quoteWorkDir(), `photo_${uuidv4()}.${type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'}`);
  fs.writeFileSync(file, buf);
  return file;
}

/** A stored or public picture as a local file, kept for a few minutes (previews ask again and again). Null when it cannot be had. */
export async function localPicture(address: string | null): Promise<string | null> {
  if (!address) return null;
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < CACHE_MS && fs.existsSync(hit.file)) return hit.file;
  try {
    const key = imageKey(address) ?? ownAvatarKey(address);
    const file = key ? await R2FileManager.downloadFromR2(key) : address.startsWith('https://') ? await fetchPublicPhoto(address) : null;
    if (!file) return null;
    if (cache.size > 40) for (const [k, v] of cache) { if (Date.now() - v.at > CACHE_MS) { fs.rmSync(v.file, { force: true }); cache.delete(k); } }
    cache.set(address, { file, at: Date.now() });
    return file;
  } catch (error) {
    logger.warn('Quote card picture not available', { error: (error as Error).message });
    return null;
  }
}

/** The card's picture and logo as local files, as its style asks; null where none is wanted or found. */
export async function cardPictures(userId: string, take: TakeRef, style: QuoteStyle, speaker: string): Promise<{ picture: string | null; logo: string | null }> {
  const [project, brand] = await Promise.all([
    style.picture === 'cover' ? Project.findById(take.projectId).select('thumbnail').lean<{ thumbnail?: string }>() : null,
    style.logo ? brandOf(userId) : null,
  ]);
  const pictureAt = style.picture === 'speaker' ? await speakerPhoto(take, speaker) : style.picture === 'cover' ? project?.thumbnail ?? null : null;
  const logoAt = brand?.logo && imageKey(brand.logo) ? brand.logo : null;
  const [picture, logo] = await Promise.all([localPicture(pictureAt), localPicture(logoAt)]);
  return { picture, logo };
}
