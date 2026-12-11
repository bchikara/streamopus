import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { EditTemplate } from '../models/EditTemplate';
import { Edit } from '../models/Project';
import { ownedRecording } from '../services/editSource';
import { cleanTemplateName, keepOwnTemplateSounds, listFilter, MAX_TEMPLATES, ownedFilter, ownedTemplateFilter } from '../services/editTemplates';
import { isEmptyLook, sanitizeTemplateLook } from '../utils/editTemplateSchema';
import { logger } from '../utils/logger';
import { currentWorkspace } from '../services/workspaceAccess';
import { MAX_SHARED } from '../services/workspaceTemplates';

/**
 * A person's edit templates (/api/edit-templates): list, save, change, delete. Owner only;
 * anything that is not the caller's answers 404. A template is kept for one show (the show of the
 * edit or take it was saved from) or for every show. The look is cleaned by
 * utils/editTemplateSchema.ts, so no clip, word or person of a take can be stored in one.
 */

const userIdOf = (req: Request) => String(req.user?.userId);
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Not found' }); };

interface TemplateLean { _id: mongoose.Types.ObjectId; userId?: mongoose.Types.ObjectId; name: string; look: unknown; projectId?: mongoose.Types.ObjectId | null; from?: string; workspaceId?: mongoose.Types.ObjectId | null; updatedAt: Date }

/** `shared`: offered to the whole workspace (collab-templates); `mine`: the caller made it, so may change or delete it here. */
const view = (t: TemplateLean, me?: string) => ({
  id: String(t._id), name: t.name, look: sanitizeTemplateLook(t.look), showOnly: Boolean(t.projectId), ...(t.from ? { from: t.from } : {}), updatedAt: t.updatedAt.toISOString(),
  shared: Boolean(t.workspaceId), mine: me === undefined || String(t.userId) === me,
});

/** The show (project id) named by `editId` or `recordingId`, when it is the caller's; null when none is named; 'missing' when one is named but not theirs. */
async function showOf(q: { editId?: unknown; recordingId?: unknown }, userId: string): Promise<string | null | 'missing'> {
  if (typeof q.editId === 'string' && q.editId) {
    const filter = ownedFilter(q.editId, userId);
    const edit = filter ? await Edit.findOne(filter).select('projectId').lean<{ projectId: mongoose.Types.ObjectId }>() : null;
    return edit ? String(edit.projectId) : 'missing';
  }
  if (typeof q.recordingId === 'string' && q.recordingId) {
    const rec = await ownedRecording(q.recordingId, userId);
    return rec ? String(rec.projectId) : 'missing';
  }
  return null;
}

/** GET /api/edit-templates?editId=|recordingId=: the caller's templates for that show and for every show, newest change first. */
export const listEditTemplates = async (req: Request, res: Response): Promise<void> => {
  try {
    const show = await showOf(req.query, userIdOf(req));
    const { ws } = await currentWorkspace(userIdOf(req));
    const filter = show === 'missing' ? null : listFilter(userIdOf(req), show, String(ws._id));
    if (!filter) { notFound(res); return; }
    const list = await EditTemplate.find(filter).sort({ updatedAt: -1 }).limit(MAX_TEMPLATES + MAX_SHARED).lean<TemplateLean[]>();
    res.json({ success: true, templates: list.map((t) => view(t, userIdOf(req))) });
  } catch (error) {
    logger.error('listEditTemplates failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your templates' });
  }
};

/** The look as it will be stored, or a reason it cannot be. */
async function lookFrom(raw: unknown, userId: string): Promise<{ look: ReturnType<typeof sanitizeTemplateLook> } | { message: string }> {
  const look = await keepOwnTemplateSounds(sanitizeTemplateLook(raw), userId);
  return isEmptyLook(look) ? { message: 'This template has nothing in it to apply.' } : { look };
}

/** POST /api/edit-templates {name, look, editId?|recordingId?, showOnly?, from?}: a new template. */
export const createEditTemplate = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const body = (req.body ?? {}) as { name?: unknown; look?: unknown; editId?: unknown; recordingId?: unknown; showOnly?: unknown; from?: unknown };
    const name = cleanTemplateName(body.name);
    if (!name) { res.status(400).json({ success: false, message: 'Give the template a name.' }); return; }
    const show = body.showOnly === true ? await showOf(body, userId) : null;
    if (show === 'missing') { notFound(res); return; }
    const made = await lookFrom(body.look, userId);
    if ('message' in made) { res.status(400).json({ success: false, message: made.message }); return; }
    if ((await EditTemplate.countDocuments({ userId, workspaceId: null })) >= MAX_TEMPLATES) {
      res.status(400).json({ success: false, message: `You can keep up to ${MAX_TEMPLATES} templates. Delete one first.` });
      return;
    }
    const from = typeof body.from === 'string' && /^[\w-]{1,40}$/.test(body.from) ? body.from : undefined;
    const t = await EditTemplate.create({ userId, projectId: show, name, look: made.look, ...(from ? { from } : {}) });
    res.status(201).json({ success: true, template: view(t.toObject() as TemplateLean) });
  } catch (error) {
    logger.error('createEditTemplate failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save the template' });
  }
};

/** PATCH /api/edit-templates/:id {name?, look?, showOnly? with editId?|recordingId?}: rename, replace the look, or change where it is offered. */
export const updateEditTemplate = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const filter = ownedTemplateFilter(req.params.id, userId);
    if (!filter) { notFound(res); return; }
    const body = (req.body ?? {}) as { name?: unknown; look?: unknown; editId?: unknown; recordingId?: unknown; showOnly?: unknown };
    const set: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const name = cleanTemplateName(body.name);
      if (!name) { res.status(400).json({ success: false, message: 'Give the template a name.' }); return; }
      set.name = name;
    }
    if (body.look !== undefined) {
      const made = await lookFrom(body.look, userId);
      if ('message' in made) { res.status(400).json({ success: false, message: made.message }); return; }
      set.look = made.look;
    }
    if (typeof body.showOnly === 'boolean') {
      const show = body.showOnly ? await showOf(body, userId) : null;
      if (show === 'missing' || (body.showOnly && show === null)) { notFound(res); return; }
      set.projectId = show;
    }
    if (Object.keys(set).length === 0) { res.status(400).json({ success: false, message: 'Nothing to change.' }); return; }
    const t = await EditTemplate.findOneAndUpdate(filter, { $set: set }, { new: true }).lean<TemplateLean>();
    if (!t) { notFound(res); return; }
    res.json({ success: true, template: view(t) });
  } catch (error) {
    logger.error('updateEditTemplate failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not change the template' });
  }
};

/** DELETE /api/edit-templates/:id. Edits made with it keep their look (a template is copied in, never linked). */
export const deleteEditTemplate = async (req: Request, res: Response): Promise<void> => {
  try {
    const filter = ownedTemplateFilter(req.params.id, userIdOf(req));
    const gone = filter ? await EditTemplate.deleteOne(filter) : null;
    if (!gone?.deletedCount) { notFound(res); return; }
    res.json({ success: true });
  } catch (error) {
    logger.error('deleteEditTemplate failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the template' });
  }
};
