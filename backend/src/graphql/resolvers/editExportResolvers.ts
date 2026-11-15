import { GraphQLError } from 'graphql';
import { Document } from 'mongoose';
import { Project, Edit, Export } from '../../models/Project';
import { TranslationService } from '../../services/translationService';
import { GraphQLContext } from '../context';

interface UpdateEditInput {
  name?: string;
  timeline?: string;
  duration?: number;
  thumbnail?: string;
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

    translateTranscript: async (_: unknown, { text, targetLanguage }: { text: string; targetLanguage: string }, context: GraphQLContext) => {
      requireAuth(context);
      if (text.length > 50_000) throw new GraphQLError('Text is too long to translate', { extensions: { code: 'BAD_USER_INPUT' } });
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
