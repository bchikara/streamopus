import mongoose from 'mongoose';
import Session from '../models/Session';
import Whiteboard from '../models/Whiteboard';
import { Project } from '../models/Project';
import { canInProject } from './workspaceAccess';

/**
 * Sessions with a saved whiteboard and no takes (tracker web-whiteboard). The
 * Library is built from takes, so a session where people only drew on the
 * board would never appear, though the board panel says it is saved with the
 * session in the Library. These sessions are listed as items without takes,
 * the board viewable on their page (Zoom keeps a meeting's whiteboard on the
 * meeting's page even when nothing was recorded).
 */

type Id = mongoose.Types.ObjectId;

export interface BoardOnly { sessionId: string; name: string; projectId: string; at: Date; pages: number }

/** Saved boards of these sessions with at least one page that has something on it, as page counts. */
async function pageCounts(sessionIds: Id[]): Promise<Map<string, { pages: number; savedAt: Date }>> {
  if (!sessionIds.length) return new Map();
  const rows = await Whiteboard.aggregate<{ sessionId: Id; savedAt: Date; pages: number }>([
    { $match: { sessionId: { $in: sessionIds } } },
    { $project: { sessionId: 1, savedAt: 1, pages: { $size: { $filter: { input: '$pages', cond: { $gt: [{ $size: { $ifNull: ['$$this.items', []] } }, 0] } } } } } },
    { $match: { pages: { $gt: 0 } } },
  ]);
  return new Map(rows.map((r) => [String(r.sessionId), { pages: r.pages, savedAt: r.savedAt }]));
}

/** Board-only sessions in these shows, leaving out sessions the Library already lists through their takes. */
export async function boardOnlySessions(projectIds: Id[], listed: ReadonlySet<string>): Promise<BoardOnly[]> {
  if (!projectIds.length) return [];
  const sessions = await Session.find({ projectId: { $in: projectIds }, kind: { $ne: 'meeting' } }).select('name projectId startedAt').lean<Array<{ _id: Id; name: string; projectId: Id; startedAt?: Date }>>();
  const open = sessions.filter((s) => !listed.has(String(s._id)));
  const counts = await pageCounts(open.map((s) => s._id));
  return open.flatMap((s) => {
    const board = counts.get(String(s._id));
    return board ? [{ sessionId: String(s._id), name: s.name, projectId: String(s.projectId), at: s.startedAt ?? board.savedAt, pages: board.pages }] : [];
  });
}

/** One board-only session for its Library page, when the caller may see its show; null otherwise. */
export async function boardOnlySession(userId: string, sessionId: string): Promise<BoardOnly | null> {
  const s = await Session.findById(sessionId).select('name projectId startedAt kind').lean<{ _id: Id; name: string; projectId?: Id; startedAt?: Date; kind?: string } | null>();
  if (!s?.projectId || s.kind === 'meeting' || !(await canInProject(userId, s.projectId, 'view'))) return null;
  const board = (await pageCounts([s._id])).get(String(s._id));
  return board ? { sessionId: String(s._id), name: s.name, projectId: String(s.projectId), at: s.startedAt ?? board.savedAt, pages: board.pages } : null;
}

/** Library list rows for board-only sessions: no takes, no files, `board` = pages drawn. */
export async function boardOnlyListItems(projectIds: Id[], listed: ReadonlySet<string>, showName: ReadonlyMap<string, string>) {
  return (await boardOnlySessions(projectIds, listed)).map((b) => ({
    key: b.sessionId, sessionId: b.sessionId, name: b.name, showId: b.projectId, showName: showName.get(b.projectId) ?? 'Show',
    at: b.at.toISOString(), durationSec: 0, takes: [], people: [] as string[], tracks: 0, tracksReady: 0, tracksFailed: 0, clipsWaiting: 0, board: b.pages,
  }));
}

/** The Library page of a board-only session (`GET /api/library/:key`), or null. */
export async function boardOnlyItem(userId: string, sessionId: string) {
  const b = await boardOnlySession(userId, sessionId);
  if (!b) return null;
  const show = await Project.findById(b.projectId).select('name').lean<{ name: string } | null>();
  return { name: b.name, showId: b.projectId, showName: show?.name ?? 'Show', at: b.at.toISOString(), takes: [], clips: [], board: b.pages };
}
