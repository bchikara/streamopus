import { MultipartUpload } from '../../models/MultipartUpload';
import Project from '../../models/Project';
import { openUploadQuery, toResumable, type OpenUploadDoc, type ResumableUpload } from './resumable';
import { canInProject } from '../workspaceAccess';

/**
 * One person's added files whose upload stopped part way (tab closed, network
 * gone, browser crashed), newest first, with the parts the server holds. Only
 * their own uploads (the query is by userId), never studio take segments.
 */
export async function listOpenUploads(userId: string, now = Date.now(), phoneUploadId?: string): Promise<ResumableUpload[]> {
  const docs = await MultipartUpload.find(openUploadQuery(userId, now, phoneUploadId))
    .select('uploadId projectId multitrack fileName fileSize fileType mimeType totalParts partSize fingerprint completedParts.partNumber completedParts.size createdAt updatedAt')
    .sort({ updatedAt: -1 })
    .limit(50)
    .lean<OpenUploadDoc[]>();
  if (!docs.length) return [];
  const ids = Array.from(new Set(docs.map((d) => String(d.projectId))));
  const allowed: string[] = [];
  for (const id of ids) if (await canInProject(userId, id, 'edit')) allowed.push(id);
  const projects = await Project.find({ _id: { $in: allowed } }).select('name').lean<Array<{ _id: unknown; name: string }>>();
  const names = new Map(projects.map((p) => [String(p._id), p.name]));
  // A show deleted (or no longer theirs) since: nothing to resume into.
  return docs.filter((d) => names.has(String(d.projectId))).map((d) => toResumable(d, names));
}
