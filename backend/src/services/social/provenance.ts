import mongoose from 'mongoose';
import { Export, Recording } from '../../models/Project';

/**
 * Where a published video came from, for the AI label (aiDisclosure.ts).
 * A take is AI-made when Cue's AI avatar made it (`importTags.origin`
 * 'avatar', services/aiAvatar/render.ts). The flag follows the media:
 * - a clip is cut from one take (`Clip.recordingId`);
 * - an export plays its own take and every added source of the edit as it
 *   was when the export was asked for (`Export.doc.sources[].id`, recording
 *   ids, utils/editSchema.ts EditSourceRef), so one avatar shot anywhere in
 *   an edit makes the whole export AI-made.
 * Derived on read, never stored: nothing goes stale when an edit changes.
 */

type Id = mongoose.Types.ObjectId;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The recording ids an edit document plays besides its own take. */
export function editSourceIds(doc: unknown): Id[] {
  const sources = rec(doc).sources;
  if (!Array.isArray(sources)) return [];
  return sources
    .map((s) => rec(s).id)
    .filter((id): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
}

/** True when any of these takes was made by Cue's AI avatar. */
export async function anyAiMade(ids: Id[]): Promise<boolean> {
  if (!ids.length) return false;
  return Boolean(await Recording.exists({ _id: { $in: ids }, 'importTags.origin': 'avatar' }));
}

/** An export: its take plus the edit's added sources at the time of the export. */
export async function exportIsAiMade(exportId: Id | string, recordingId: Id): Promise<boolean> {
  const row = await Export.findById(exportId).select('doc.sources').lean<{ doc?: unknown }>();
  return anyAiMade([recordingId, ...editSourceIds(row?.doc)]);
}

/** A clip (or a take): the take it was cut from. */
export const takeIsAiMade = (recordingId: Id): Promise<boolean> => anyAiMade([recordingId]);
