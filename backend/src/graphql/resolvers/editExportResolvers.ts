import { GraphQLError } from 'graphql';
import mongoose, { Document } from 'mongoose';
import { Project, Edit, Export } from '../../models/Project';
import { TranslationService } from '../../services/translationService';
import { GraphQLContext } from '../context';

interface CreateEditInput {
  projectId: string;
  recordingId: string;
  name: string;
  timeline: string;
  duration: number;
}

interface UpdateEditInput {
  name?: string;
  timeline?: string;
  duration?: number;
  thumbnail?: string;
}

interface CreateExportInput {
  projectId: string;
  recordingId: string;
  editId?: string;
  name: string;
  format: string;
  resolution?: string;
}

function requireAuth(context: GraphQLContext): void {
  if (!context.user) {
    throw new GraphQLError('Authentication required', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}

export const editExportResolvers = {
  Query: {
    edit: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      requireAuth(context);
      const edit = await Edit.findById(id);
      if (!edit) {
        throw new GraphQLError('Edit not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const project = await Project.findOne({ _id: edit.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      return edit;
    },

    projectExports: async (_: unknown, { projectId }: { projectId: string }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return Export.find({ projectId }).sort({ createdAt: -1 });
    },
  },

  Mutation: {
    createEdit: async (_: unknown, { input }: { input: CreateEditInput }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: input.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      const edit = new Edit({
        projectId: input.projectId,
        recordingId: input.recordingId,
        name: input.name,
        timeline: input.timeline,
        duration: input.duration,
      });
      await edit.save();
      project.edits.push(edit._id as mongoose.Types.ObjectId);
      await project.save();
      return { success: true, message: 'Edit created successfully', edit };
    },

    updateEdit: async (_: unknown, { id, input }: { id: string; input: UpdateEditInput }, context: GraphQLContext) => {
      requireAuth(context);
      const edit = await Edit.findById(id);
      if (!edit) {
        throw new GraphQLError('Edit not found', { extensions: { code: 'NOT_FOUND' } });
      }
      const project = await Project.findOne({ _id: edit.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      if (input.name !== undefined) edit.name = input.name;
      if (input.timeline !== undefined) edit.timeline = input.timeline;
      if (input.duration !== undefined) edit.duration = input.duration;
      if (input.thumbnail !== undefined) edit.thumbnail = input.thumbnail;
      await edit.save();
      return { success: true, message: 'Edit updated successfully', edit };
    },

    createExport: async (_: unknown, { input }: { input: CreateExportInput }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: input.projectId, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Unauthorized', { extensions: { code: 'FORBIDDEN' } });
      }
      const exportJob = new Export({
        projectId: input.projectId,
        recordingId: input.recordingId,
        editId: input.editId,
        name: input.name,
        format: input.format,
        resolution: input.resolution,
        status: 'pending',
      });
      await exportJob.save();
      project.exports.push(exportJob._id as mongoose.Types.ObjectId);
      await project.save();
      return { success: true, message: 'Export created successfully', export: exportJob };
    },

    translateTranscript: async (_: unknown, { text, targetLanguage }: { text: string; targetLanguage: string }) => {
      const translatedText = await TranslationService.translateText(text, targetLanguage);
      return { translatedText };
    },
  },

  Edit: {
    id: (parent: Document) => String(parent._id),
    projectId: (parent: Document & { projectId: unknown }) => String(parent.projectId),
    recordingId: (parent: Document & { recordingId: unknown }) => String(parent.recordingId),
    createdAt: (parent: Document & { createdAt?: Date }) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: Document & { updatedAt?: Date }) => parent.updatedAt?.toISOString() || new Date().toISOString(),
  },

  Export: {
    id: (parent: Document) => String(parent._id),
    projectId: (parent: Document & { projectId: unknown }) => String(parent.projectId),
    recordingId: (parent: Document & { recordingId: unknown }) => String(parent.recordingId),
    editId: (parent: Document & { editId?: unknown }) => parent.editId ? String(parent.editId) : null,
    createdAt: (parent: Document & { createdAt?: Date }) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: Document & { updatedAt?: Date }) => parent.updatedAt?.toISOString() || new Date().toISOString(),
  },
};
