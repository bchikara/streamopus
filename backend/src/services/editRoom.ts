import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import { Edit, Project } from '../models/Project';
import User from '../models/User';
import { logger } from '../utils/logger';
import { NOT_TRASHED } from '../utils/trashRules';
import { can, type WorkspaceRole } from '../utils/workspaceRoles';
import { projectAccess } from './workspaceAccess';
import { socketRef } from './socketRef';

/**
 * Who has an edit open, and telling them when it changes (tracker
 * collab-coediting, phase 1). One Socket.IO room per edit AND per workspace:
 * `edit:<workspace or u<owner>>:<editId>`, so a room name can never be shared
 * by two workspaces. Access is checked here on every join and every presence
 * message (socket/handlers/editRoomHandlers.ts) and on every save (REST, the
 * edit controller), never taken from the client.
 */

export interface EditAccess { editId: string; room: string; role: WorkspaceRole; canEdit: boolean }

/** Every socket that joined an edit room also sits here, so a workspace change can re-check that person's rooms. */
export const editsOfUser = (userId: string): string => `edits-of:${userId}`;

type Home = { workspaceId?: unknown; userId?: unknown };
export const editRoomName = (project: Home, editId: string): string => `edit:${project.workspaceId ? String(project.workspaceId) : `u${String(project.userId)}`}:${editId}`;

const validId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && String(new mongoose.Types.ObjectId(v)) === v;

/** The caller's access to one edit (not in the Trash), or null when they may not even see it. */
export async function editAccess(editId: unknown, userId: unknown): Promise<EditAccess | null> {
  if (!validId(editId) || !validId(userId)) return null;
  try {
    const row = await Edit.findOne({ _id: editId, ...NOT_TRASHED }).select('projectId').lean<{ projectId: mongoose.Types.ObjectId }>();
    if (!row) return null;
    const access = await projectAccess(userId, row.projectId, 'view');
    if (!access.ok) return null;
    return { editId, room: editRoomName(access.project, editId), role: access.role, canEdit: can(access.role, 'edit') };
  } catch (error) {
    logger.error('editAccess failed', error as Error);
    return null;
  }
}

/** A person's display name for presence (first 60 characters). */
export async function displayName(userId: string): Promise<string> {
  const u = validId(userId) ? await User.findById(userId).select('name').lean<{ name?: string }>() : null;
  return (u?.name ?? '').trim().slice(0, 60) || 'Someone';
}

/** The top-level parts of the document a save changed (names only, never content). */
export function changedParts(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).slice(0, 20);
}

export interface SavedNotice { editId: string; rev: number; by: { id: string; name: string }; parts: string[]; renamed: boolean }

/**
 * After a save is stored: tells everyone with the edit open which revision is
 * now on the server, who made it and which parts changed. The document itself
 * is not sent; each editor fetches it over REST, which checks access again.
 */
export async function announceSave(edit: { _id: unknown; projectId: unknown }, notice: Omit<SavedNotice, 'by'> & { byId: string }): Promise<void> {
  const io = socketRef();
  if (!io) return;
  try {
    const project = await Project.findById(edit.projectId).select('workspaceId userId').lean<Home>();
    if (!project) return;
    const payload: SavedNotice = { editId: notice.editId, rev: notice.rev, parts: notice.parts, renamed: notice.renamed, by: { id: notice.byId, name: await displayName(notice.byId) } };
    io.to(editRoomName(project, notice.editId)).emit('edit:saved', payload);
  } catch (error) {
    logger.warn('announceSave failed', { editId: notice.editId, error: (error as Error).message });
  }
}

interface JoinedEdit { room: string; canEdit: boolean }
type EditData = { userId?: string; edits?: Record<string, JoinedEdit> };

/**
 * A person's role in a workspace changed, or they were removed: every socket
 * of theirs in an edit room has its access checked again now. Lost access
 * leaves the room (`edit:gone`); a changed right to edit is told (`edit:access`).
 * Works across instances (fetchSockets and leave go through the adapter).
 */
export async function recheckEditRooms(userId: string, io: Server | null = socketRef()): Promise<void> {
  if (!io) return;
  try {
    const sockets = await io.in(editsOfUser(userId)).fetchSockets();
    for (const s of sockets) {
      const data = s.data as EditData;
      for (const [editId, joined] of Object.entries(data.edits ?? {})) {
        const now = await editAccess(editId, userId);
        if (!now || now.room !== joined.room) {
          s.leave(joined.room);
          s.emit('edit:gone', { editId });
          io.to(joined.room).emit('edit:left', { editId, cid: s.id });
        } else if (now.canEdit !== joined.canEdit) {
          s.emit('edit:access', { editId, canEdit: now.canEdit });
        }
      }
    }
  } catch (error) {
    logger.warn('recheckEditRooms failed', { userId, error: (error as Error).message });
  }
}
