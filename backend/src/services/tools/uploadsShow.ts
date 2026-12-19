import { Project } from '../../models/Project';
import { workspaceScope } from '../workspaceAccess';
import { UPLOADS_SHOW } from './toolRules';

/**
 * The show a dropped file lands in when nobody picked one (Drop a file on
 * Today, the Library and the Tools hub): "Uploads" in the workspace the app
 * shows, made the first time. Viewers cannot add shows, so they get null.
 */
export async function uploadsShowFor(userId: string): Promise<{ id: string; name: string } | null> {
  const scope = await workspaceScope(userId);
  if (scope.role === 'viewer') return null;
  const found = await Project.findOne({ ...scope.filter, userId: scope.fields.userId, name: UPLOADS_SHOW }).select('_id name').lean<{ _id: unknown; name: string }>();
  if (found) return { id: String(found._id), name: found.name };
  const made = await Project.create({ ...scope.fields, name: UPLOADS_SHOW, description: 'Files you dropped in to transcribe, clip or clean.', recordings: [], edits: [], exports: [] });
  return { id: String(made._id), name: made.name };
}
