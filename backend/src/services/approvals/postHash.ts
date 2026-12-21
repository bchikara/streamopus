import mongoose from 'mongoose';
import { createHash } from 'crypto';
import { Clip } from '../../models/Clip';
import { Export } from '../../models/Project';
import { postContentHash, type HashablePost } from '../../utils/postApprovalHash';

/**
 * The content hash of a post as it would go out NOW (security review
 * 2026-12-20): the post's own fields (utils/postApprovalHash.ts) plus the
 * identity of the rendered media, so a clip re-rendered with another range,
 * captions, crop or extras, or an export re-rendered from a changed edit,
 * no longer matches what was approved.
 * - clip: its stored file key(s), each shape's file and range, the trimmed
 *   range, caption style, extras, crop and follow/auto-frame settings;
 * - export: its docHash (the version it was made from) and its file keys.
 * A source that is gone hashes as "gone", which never matches an approval.
 */

type Id = mongoose.Types.ObjectId;

const digest = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);

interface ClipMedia { s3Key?: string; startSec?: number; endSec?: number; adjustedStartSec?: number; adjustedEndSec?: number; captionStyle?: string; extras?: unknown; cropBias?: number; follow?: boolean; autoFrame?: boolean; renders?: Array<{ aspect?: string; s3Key?: string; startSec?: number; endSec?: number }> }
interface ExportMedia { docHash?: string; files?: Array<{ key?: string }>; status?: string }

export async function mediaIdentity(source: { kind: string; id: unknown }): Promise<string> {
  if (!mongoose.Types.ObjectId.isValid(String(source.id))) return 'gone';
  if (source.kind === 'clip') {
    const c = await Clip.findById(source.id as Id).select('s3Key startSec endSec adjustedStartSec adjustedEndSec captionStyle extras cropBias follow autoFrame renders').lean<ClipMedia>();
    if (!c) return 'gone';
    const renders = (c.renders ?? []).map((r) => ({ a: r.aspect ?? null, k: r.s3Key ?? null, s: r.startSec ?? null, e: r.endSec ?? null }));
    return digest({ k: c.s3Key ?? null, s: c.adjustedStartSec ?? c.startSec ?? null, e: c.adjustedEndSec ?? c.endSec ?? null, cap: c.captionStyle ?? null, x: c.extras ?? null, crop: c.cropBias ?? null, f: c.follow ?? null, af: c.autoFrame ?? null, renders });
  }
  const x = await Export.findById(source.id as Id).select('docHash files status').lean<ExportMedia>();
  if (!x) return 'gone';
  return digest({ d: x.docHash ?? null, files: (x.files ?? []).map((f) => f.key ?? null) });
}

/** The full hash: what the post says plus what it would upload. */
export async function currentPostHash(post: HashablePost): Promise<string> {
  return postContentHash({ ...post, media: await mediaIdentity(post.source) } as HashablePost);
}
