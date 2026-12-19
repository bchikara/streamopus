import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { Export, Recording } from '../../models/Project';
import { Transcript } from '../../models/Transcript';
import { NOT_TRASHED } from '../../utils/trashRules';
import type { KeywordSource } from '../../utils/seoKeyword';
import { canInProject } from '../workspaceAccess';

/**
 * What "Fix it" may read about the post's video (`POST /api/seo/fix`
 * `source: {kind, id}`, the composer's source): a clip's own words, or the
 * transcript of the take an export was made from, with the take's name.
 * Only for someone who may view that show, and never for a take in the
 * Trash; anything else gives nothing and the fix works from the copy alone.
 */

const MAX_CHARS = 40_000;

interface Ref { _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; recordingId: mongoose.Types.ObjectId; transcript?: string }

export function readSourceRef(body: unknown): { kind: 'clip' | 'export'; id: string } | null {
  const s = (body && typeof body === 'object' ? (body as { source?: unknown }).source : null) as { kind?: unknown; id?: unknown } | null;
  if (!s || (s.kind !== 'clip' && s.kind !== 'export') || typeof s.id !== 'string' || !mongoose.Types.ObjectId.isValid(s.id)) return null;
  return { kind: s.kind, id: s.id };
}

export async function keywordSourceFor(userId: string, ref: { kind: 'clip' | 'export'; id: string } | null): Promise<KeywordSource | undefined> {
  if (!ref) return undefined;
  const row = ref.kind === 'clip'
    ? await Clip.findById(ref.id).select('projectId recordingId transcript').lean<Ref>()
    : await Export.findById(ref.id).select('projectId recordingId').lean<Ref>();
  if (!row?.recordingId || !(await canInProject(userId, row.projectId, 'view'))) return undefined;
  const recording = await Recording.findOne({ _id: row.recordingId, ...NOT_TRASHED }).select('name').lean<{ name?: string }>();
  if (!recording) return undefined;
  const text = row.transcript?.trim()
    || (await Transcript.findOne({ recordingId: row.recordingId }).select('fullText').lean<{ fullText?: string }>())?.fullText?.trim()
    || '';
  return text ? { transcript: text.slice(0, MAX_CHARS), title: recording.name ?? '' } : undefined;
}
