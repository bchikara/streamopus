import mongoose from 'mongoose';
import { SoundFile } from '../models/SoundFile';
import { soundFileOf } from '../utils/editSounds';
import type { TemplateLook } from '../utils/editTemplateSchema';

/**
 * Who sees which edit template. Pure query builders (checked by
 * utils/__checks__/edit-template.check.ts) plus the one rule that needs the database: a template
 * may only hold sounds its owner uploaded, as an edit may (services/soundLibrary.ts).
 */

export const MAX_TEMPLATES = 40;
export const MAX_TEMPLATE_NAME = 60;

const validId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);

/**
 * The templates a person may list: in a show, their own for every show and their own for this
 * show; with no show named, all of their own; never anyone else's private ones. With `workspaceId`,
 * also every template shared with that workspace (services/workspaceTemplates.ts).
 */
export function listFilter(userId: string, showId: string | null, workspaceId?: string | null): Record<string, unknown> | null {
  if (!validId(userId)) return null;
  const uid = new mongoose.Types.ObjectId(userId);
  if (showId !== null && !validId(showId)) return null;
  const own: Record<string, unknown> = showId === null ? { userId: uid } : { userId: uid, $or: [{ projectId: null }, { projectId: new mongoose.Types.ObjectId(showId) }] };
  if (!validId(workspaceId)) return own;
  return { $or: [{ ...own, workspaceId: null }, { workspaceId: new mongoose.Types.ObjectId(workspaceId) }] };
}

/** One of the caller's templates by id (their private ones, and shared copies they made); null for anything that is not a plain id (an operator object never reaches the filter). */
export function ownedFilter(id: unknown, userId: string): Record<string, unknown> | null {
  if (!validId(id) || !validId(userId)) return null;
  return { _id: new mongoose.Types.ObjectId(id), userId: new mongoose.Types.ObjectId(userId) };
}

/** A name as stored: one line, trimmed, at most MAX_TEMPLATE_NAME characters; '' when nothing is left. */
export const cleanTemplateName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_TEMPLATE_NAME) : '');

/** The same look without the uploaded sounds that are not `userId`'s (https sounds stay). */
export async function keepOwnTemplateSounds(look: TemplateLook, userId: string): Promise<TemplateLook> {
  const files = [...new Set((look.sounds ?? []).map((s) => soundFileOf(s.src)).filter((f): f is string => Boolean(f)))];
  if (files.length === 0) return look;
  const owned = new Set((await SoundFile.find({ userId, file: { $in: files } }).select('file').lean<Array<{ file: string }>>()).map((s) => s.file));
  const sounds = (look.sounds ?? []).filter((s) => { const f = soundFileOf(s.src); return !f || owned.has(f); });
  const { sounds: _all, ...rest } = look;
  return sounds.length ? { ...rest, sounds } : rest;
}
