import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import Project from '../models/Project';

/**
 * One answer to "may this person be in this session, and as what?". The
 * owner is the host. Anyone on the session's crew list (added when they
 * entered through the join link) has the role they were given there.
 * Everyone else has no access. The studio page, the LiveKit token and
 * uploads all ask here so the rule lives in one place.
 */

export type SessionRole = 'host' | 'producer' | 'guest';

type SessionLike = Pick<ISession, 'userId' | 'crew'>;

export function roleInSession(session: SessionLike, userId: string | undefined): SessionRole | null {
  if (!userId) return null;
  if (String(session.userId) === String(userId)) return 'host';
  const member = session.crew?.find((c) => String(c.userId) === String(userId));
  return member ? member.role : null;
}

export async function findSessionRole(sessionId: string, userId: string | undefined): Promise<{ session: ISession; role: SessionRole } | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const session = await Session.findById(sessionId);
  if (!session) return null;
  const role = roleInSession(session, userId);
  return role ? { session, role } : null;
}

/**
 * Uploads land in a project. The project owner may always upload. Someone
 * else may upload only into the project of a session they are crew on,
 * which is how a guest's own tracks reach the host's show.
 */
export async function canUploadTo(userId: string, projectId: string | undefined, sessionId: string | undefined): Promise<boolean> {
  if (!projectId || !mongoose.Types.ObjectId.isValid(projectId)) return false;
  const project = await Project.findById(projectId).select('userId');
  if (!project) return false;
  // A session named on the upload must really be this project's and the
  // caller's, owner included: it skips the storage limit and labels the
  // recording, so it cannot be borrowed from someone else's session.
  if (!sessionId) return String(project.userId) === String(userId);
  const found = await findSessionRole(sessionId, userId);
  return Boolean(found && found.session.projectId && String(found.session.projectId) === String(projectId));
}
