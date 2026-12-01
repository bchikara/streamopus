import mongoose from 'mongoose';
import { Project } from '../../models/Project';
import { addPublisherRun } from '../../queues/publisherQueue';
import { workspaceScope } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { logDecision } from './log';
import { recentRecordingsWithClips } from './run';
import { loadSettings, PublisherError } from './settings';

/** POST /api/social/publisher/run: "Run now" over the workspace's takes with clips from the last 14 days. */
export async function runNow(userId: string): Promise<{ queued: number }> {
  const { ws, role, filter } = await workspaceScope(userId);
  if (!can(role, 'edit')) throw new PublisherError(403, 'Viewers cannot run the Publisher. Ask an admin for Editor access.');
  const s = await loadSettings(ws._id as mongoose.Types.ObjectId);
  if (!s.enabled) throw new PublisherError(409, 'Turn the Publisher on first.', 'off');
  if (s.paused) throw new PublisherError(409, 'The Publisher is paused. Resume it first.', 'paused');
  const shows = await Project.find(filter).distinct('_id') as mongoose.Types.ObjectId[];
  const ids = shows.length ? await recentRecordingsWithClips(shows) : [];
  for (const id of ids) await addPublisherRun(id);
  await logDecision({ workspaceId: ws._id as mongoose.Types.ObjectId, kind: 'run', userId, message: ids.length ? `Run started by hand over ${ids.length} take${ids.length === 1 ? '' : 's'} with clips from the last 14 days.` : 'Run started by hand: no takes with clips in the last 14 days.' });
  return { queued: ids.length };
}
