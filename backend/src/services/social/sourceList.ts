import mongoose from 'mongoose';
import { Export, Project } from '../../models/Project';
import { Clip } from '../../models/Clip';
import { workspaceScope } from '../workspaceAccess';

/**
 * What "New post" in Library > Posts can start from: the workspace's
 * finished video exports and rendered clips, newest first. Opening one goes
 * through GET /api/social/compose, which checks access and approval again.
 */

type Id = mongoose.Types.ObjectId;

export interface SourceItem { kind: 'export' | 'clip'; id: string; name: string; showName: string; aspect?: string; durationSec?: number; at: string }

const VIDEO_FORMATS = ['mp4', 'mov', 'webm'];
const READY_EXPORT = ['ready', 'completed'];

export async function listSources(userId: string, limit = 40): Promise<SourceItem[]> {
  const { filter } = await workspaceScope(userId);
  const shows = await Project.find(filter).select('_id name').lean<Array<{ _id: Id; name?: string }>>();
  const showName = new Map(shows.map((s) => [String(s._id), s.name || 'Untitled']));
  const ids = shows.map((s) => s._id);
  if (!ids.length) return [];
  const [exports, clips] = await Promise.all([
    Export.find({ projectId: { $in: ids }, status: { $in: READY_EXPORT }, format: { $in: VIDEO_FORMATS }, $or: [{ kind: 'video' }, { kind: { $exists: false } }] })
      .sort({ updatedAt: -1 }).limit(limit).select('projectId name durationSec resolution updatedAt').lean<Array<{ _id: Id; projectId: Id; name: string; durationSec?: number; resolution?: string; updatedAt: Date }>>(),
    Clip.find({ projectId: { $in: ids }, status: 'ready' })
      .sort({ updatedAt: -1 }).limit(limit).select('projectId title aspectRatio startSec endSec adjustedStartSec adjustedEndSec updatedAt')
      .lean<Array<{ _id: Id; projectId: Id; title?: string; aspectRatio?: string; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number; updatedAt: Date }>>(),
  ]);
  const items: SourceItem[] = [
    ...exports.map((e) => ({ kind: 'export' as const, id: String(e._id), name: e.name, showName: showName.get(String(e.projectId)) ?? '', durationSec: e.durationSec, at: e.updatedAt.toISOString() })),
    ...clips.map((c) => ({
      kind: 'clip' as const, id: String(c._id), name: c.title || 'Clip', showName: showName.get(String(c.projectId)) ?? '', aspect: c.aspectRatio,
      durationSec: Math.max(0, (c.adjustedEndSec ?? c.endSec) - (c.adjustedStartSec ?? c.startSec)), at: c.updatedAt.toISOString(),
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
