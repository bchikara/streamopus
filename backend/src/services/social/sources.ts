import mongoose from 'mongoose';
import type { Readable } from 'stream';
import { Export } from '../../models/Project';
import { Clip } from '../../models/Clip';
import { MetadataDraft } from '../../models/MetadataDraft';
import { canInProject } from '../workspaceAccess';
import { downloadAllowed } from '../approvals/gates';
import { statusOf } from '../export/exportStore';
import { storedSize } from '../export/storage';
import { streamService } from '../streamService';
import { youtubeChapters } from '../metadata/metadataDraft';
import type { ReadRange } from './types';
import { defaultFbFormat, type FbFormat } from './metaRules';
import { RepurposeDraft } from '../../models/RepurposeDraft';
import { THREAD_SEPARATOR } from '../repurpose/starter';
import { fitX, lxDraft } from './lxPosts';
import { exportIsAiMade, takeIsAiMade } from './provenance';
import { withAiLine } from './aiDisclosure';
import { sponsorTagFor } from '../money/sponsors';
import type { SponsorTag } from '../../utils/payments/sponsorRules';

/**
 * What can be published: a ready video export (the editor's) or a rendered
 * clip in one of its shapes. The file is read from storage in ranges while
 * it uploads, never copied whole. Publishing an export follows the same
 * approval rule as downloading it.
 */

type Id = mongoose.Types.ObjectId;
export type SourceKind = 'export' | 'clip';

export interface PublishSource {
  kind: SourceKind;
  id: string;
  projectId: Id;
  recordingId: Id;
  name: string;
  key: string;
  size: number;
  contentType: string;
  durationSec?: number;
  /** '9:16', '16:9', '1:1'... */
  aspect: string;
  thumbnailKey?: string;
  /** Chapters as written into the file (seconds of the file). */
  chapters: Array<{ start: number; title: string }>;
  /** Made with Cue's AI avatar (provenance.ts): every post of it carries the AI label (aiDisclosure.ts). */
  aiGenerated: boolean;
  /** Sponsored content (services/money/sponsors.ts): every post of it carries the paid partnership line (utils/payments/sponsorRules.ts). */
  sponsor?: SponsorTag | null;
}

export type SourceResult = { ok: true; src: PublishSource } | { ok: false; status: 404 | 409 | 403; message: string };

const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const notFound: SourceResult = { ok: false, status: 404, message: 'That video was not found.' };
const valid = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

function aspectOf(resolution?: string): string {
  const m = resolution ? /(\d+)\s*x\s*(\d+)/i.exec(resolution) : null;
  if (!m) return '16:9';
  const [w, h] = [Number(m[1]), Number(m[2])];
  return w === h ? '1:1' : h > w ? '9:16' : '16:9';
}

interface ExportRow {
  _id: Id; projectId: Id; recordingId: Id; name: string; status: string; kind?: string; format: string; resolution?: string;
  files?: Array<{ key: string; sizeBytes: number; contentType: string }>; thumbnail?: string; chapters?: Array<{ start: number; title: string }>; durationSec?: number;
}

async function fromExport(userId: string, id: string): Promise<SourceResult> {
  const row = await Export.findById(id).select('-doc').lean<ExportRow>();
  if (!row || !(await canInProject(userId, row.projectId, 'edit'))) return notFound;
  const file = row.files?.[0];
  if (statusOf(row as never) !== 'ready' || !file) return { ok: false, status: 409, message: 'This export is not ready yet.' };
  if ((row.kind && row.kind !== 'video') || !VIDEO_TYPES[row.format]) return { ok: false, status: 409, message: 'Only video exports can be published.' };
  const gate = await downloadAllowed(userId, row);
  if (!gate.ok) return { ok: false, status: 403, message: 'This export needs approval before it is published.' };
  return {
    ok: true,
    src: {
      kind: 'export', id, projectId: row.projectId, recordingId: row.recordingId, name: row.name, key: file.key, size: file.sizeBytes,
      contentType: VIDEO_TYPES[row.format], durationSec: row.durationSec, aspect: aspectOf(row.resolution), thumbnailKey: row.thumbnail, chapters: row.chapters ?? [],
      aiGenerated: await exportIsAiMade(row._id, row.recordingId), sponsor: await sponsorTagFor(row.recordingId, row._id),
    },
  };
}

interface ClipRow {
  _id: Id; projectId: Id; recordingId: Id; title: string; status: string; s3Key?: string; size?: number; aspectRatio?: string; thumbnail?: string;
  startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number;
  renders?: Array<{ aspect: string; s3Key: string; size: number; startSec: number; endSec: number }>;
}

async function fromClip(userId: string, id: string, aspect?: string): Promise<SourceResult> {
  const clip = await Clip.findById(id).select('projectId recordingId title status s3Key size aspectRatio thumbnail renders startSec endSec adjustedStartSec adjustedEndSec').lean<ClipRow>();
  if (!clip || !(await canInProject(userId, clip.projectId, 'edit'))) return notFound;
  const renders = clip.renders ?? [];
  const render = renders.find((r) => r.aspect === aspect) ?? renders.find((r) => r.aspect === '9:16') ?? renders[0];
  const key = render?.s3Key ?? clip.s3Key;
  if (clip.status !== 'ready' || !key) return { ok: false, status: 409, message: 'Make the clip file first, then publish it.' };
  const size = render?.size || clip.size || (await storedSize(key)) || 0;
  const start = render?.startSec ?? clip.adjustedStartSec ?? clip.startSec;
  const end = render?.endSec ?? clip.adjustedEndSec ?? clip.endSec;
  return {
    ok: true,
    src: {
      kind: 'clip', id, projectId: clip.projectId, recordingId: clip.recordingId, name: clip.title || 'Clip', key, size, contentType: 'video/mp4',
      durationSec: Math.max(0, end - start), aspect: render?.aspect ?? clip.aspectRatio ?? '9:16', thumbnailKey: clip.thumbnail, chapters: [],
      aiGenerated: await takeIsAiMade(clip.recordingId), sponsor: await sponsorTagFor(clip.recordingId),
    },
  };
}

export async function resolveSource(userId: string, raw: unknown): Promise<SourceResult> {
  const x = (raw && typeof raw === 'object' ? raw : {}) as { kind?: unknown; id?: unknown; aspect?: unknown };
  if (!valid(x.id)) return notFound;
  if (x.kind === 'export') return fromExport(userId, x.id);
  if (x.kind === 'clip') return fromClip(userId, x.id, typeof x.aspect === 'string' ? x.aspect : undefined);
  return notFound;
}

/** A vertical video up to 3 minutes is a Short on YouTube. */
export const isShort = (src: Pick<PublishSource, 'aspect' | 'durationSec'>): boolean => src.aspect === '9:16' && (src.durationSec ?? Infinity) <= 180;

/** The composer's starting words: the take's AI-written copy when there is some, else the file's name. */
export interface ComposeDraft {
  youtube: { title: string; description: string; tags: string[] };
  tiktok: { caption: string };
  /** Short-form caption (the TikTok copy) for Instagram. */
  instagram: { caption: string };
  /** Facebook takes the YouTube title and description; the format starts from the file's shape (defaultFbFormat). */
  facebook: { title: string; description: string; format: FbFormat };
  /** The take's LinkedIn post and the hook of its X thread from Library > Writing (RepurposeDraft), else lxDraft's lines. */
  linkedin: { commentary: string };
  x: { text: string };
  chapterText: string;
}

/**
 * The whole take's LinkedIn post and X thread written in Library > Writing
 * (ai-repurpose-text), for an export only (a clip is one moment, not the
 * show). Only text the AI wrote or the owner kept counts: Cue's starter has
 * "[add the link]" placeholders. X starts from the thread's first post (its
 * "1/n" tag dropped): the composer posts one X post per target today.
 */
async function repurposeDraft(src: PublishSource): Promise<{ linkedin?: string; x?: string }> {
  if (src.kind === 'clip') return {};
  const rows = await RepurposeDraft.find({ recordingId: src.recordingId, kind: { $in: ['linkedin', 'x-thread'] }, source: { $in: ['ai', 'owner'] } })
    .select('kind body').lean<Array<{ kind: string; body: string }>>();
  const li = rows.find((r) => r.kind === 'linkedin')?.body.trim();
  const hook = rows.find((r) => r.kind === 'x-thread')?.body.split(THREAD_SEPARATOR)[0]?.replace(/\s+\d+\/\d+$/, '').trim();
  return { ...(li ? { linkedin: li } : {}), ...(hook ? { x: fitX(hook) } : {}) };
}

export async function draftFor(src: PublishSource): Promise<ComposeDraft> {
  const draft = await MetadataDraft.findOne({ recordingId: src.recordingId }).select('platforms').lean<{ platforms?: { youtube?: { title: string; description: string; tags: string[] }; tiktok?: { caption: string } } }>();
  const yt = draft?.platforms?.youtube;
  const chapterText = youtubeChapters(src.chapters.map((c) => ({ startSec: c.start, title: c.title })), src.durationSec);
  const short = isShort(src);
  const [rp, lx] = await Promise.all([repurposeDraft(src), lxDraft(src)]);
  // Platforms with no AI label field carry the line in their words (aiDisclosure.ts); it starts there so the person sees it.
  const ai = (text: string, onlyIf = true): string => (src.aiGenerated && onlyIf ? withAiLine(text) : text);
  const fbFormat = defaultFbFormat(src);
  const fbDescription = src.kind === 'clip' ? '' : (yt?.description ?? '').replace(/\n*Chapters\n[\s\S]*$/, '');
  return {
    youtube: { title: (src.kind === 'clip' ? src.name : yt?.title || src.name).slice(0, 100), description: src.kind === 'clip' ? '' : (yt?.description ?? '').replace(/\n*Chapters\n[\s\S]*$/, ''), tags: short ? [] : yt?.tags ?? [] },
    tiktok: { caption: draft?.platforms?.tiktok?.caption ?? '' },
    instagram: { caption: draft?.platforms?.tiktok?.caption ?? '' },
    facebook: { title: src.kind === 'clip' ? src.name : yt?.title || src.name, description: ai(fbDescription, fbFormat === 'video'), format: fbFormat },
    linkedin: { commentary: ai(rp.linkedin ?? lx.linkedin.commentary) },
    x: { text: rp.x ?? lx.x.text },
    chapterText,
  };
}

async function collect(body: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of body) parts.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(parts);
}

/** Reads ranges of a stored file. */
export const storageReader = (key: string): ReadRange => async (start, end) => collect(await streamService.createR2ReadStream(key, start, end));
