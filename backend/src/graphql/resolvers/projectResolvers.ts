import crypto from 'crypto';
import { GraphQLError } from 'graphql';
import { Project, Recording, Edit, Export, IProject } from '../../models/Project';
import Session from '../../models/Session';
import { GraphQLContext } from '../context';
import { logger } from '../../utils/logger';

interface CreateProjectInput {
  name?: string;
  description?: string;
  sessionId?: string;
}

interface UpdateProjectInput {
  name?: string;
  description?: string;
  thumbnail?: string;
}

// Resolver parent: a hydrated Project document whose `sessionId` may be a
// populated Session subdocument (carrying its own `_id`) rather than a raw ObjectId.
type ProjectParent = Omit<IProject, 'sessionId'> & {
  sessionId?: { _id?: unknown } | null;
};

function requireAuth(context: GraphQLContext): void {
  if (!context.user) {
    throw new GraphQLError('Authentication required', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}

function buildSortCriteria(sortBy?: string): Record<string, 1 | -1> {
  switch (sortBy) {
    case 'lastViewed': return { lastViewedAt: -1 };
    case 'lastCreated': return { createdAt: -1 };
    case 'az': return { name: 1 };
    case 'za': return { name: -1 };
    default: return { createdAt: -1 };
  }
}

const projectResolvers = {
  Query: {
    projects: async (_: unknown, { sortBy }: { sortBy?: string }, context: GraphQLContext) => {
      requireAuth(context);
      return Project.find({ userId: context.user!.userId })
        .sort(buildSortCriteria(sortBy))
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');
    },

    project: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: id, userId: context.user!.userId })
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }
      project.lastViewedAt = new Date();
      await project.save();
      return project;
    },

    projectBySession: async (_: unknown, { sessionId }: { sessionId: string }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOneAndUpdate(
        { sessionId, userId: context.user!.userId },
        {
          $setOnInsert: {
            userId: context.user!.userId,
            sessionId,
            name: 'Untitled Studio Recording',
            description: '',
            recordings: [],
            edits: [],
            exports: [],
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      )
        .populate('recordings')
        .populate('edits')
        .populate('exports')
        .populate('sessionId');

      logger.debug('projectBySession resolved', { sessionId, projectId: project._id });
      return project;
    },

    queuePositions: async (_: unknown, __: unknown, context: GraphQLContext) => {
      requireAuth(context);
      const { QueueManagementService } = await import('../../services/queueManagementService');
      return QueueManagementService.getAllQueuePositions();
    },
  },

  Mutation: {
    createProject: async (_: unknown, { input }: { input: CreateProjectInput }, context: GraphQLContext) => {
      requireAuth(context);
      const project = new Project({
        userId: context.user!.userId,
        name: input.name || 'Untitled',
        description: input.description || '',
        sessionId: input.sessionId || undefined,
        recordings: [],
        edits: [],
        exports: [],
      });
      await project.save();
      return { success: true, message: 'Project created successfully', project };
    },

    updateProject: async (_: unknown, { id, input }: { id: string; input: UpdateProjectInput }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: id, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }
      if (input.name !== undefined) project.name = input.name;
      if (input.description !== undefined) project.description = input.description;
      if (input.thumbnail !== undefined) project.thumbnail = input.thumbnail;
      await project.save();
      return { success: true, message: 'Project updated successfully', project };
    },

    generateShareLink: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: id, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }
      project.shareLink = crypto.randomBytes(16).toString('hex');
      await project.save();
      return { success: true, message: 'Share link generated successfully', project };
    },

    removeShareLink: async (_: unknown, { id }: { id: string }, context: GraphQLContext) => {
      requireAuth(context);
      const project = await Project.findOne({ _id: id, userId: context.user!.userId });
      if (!project) {
        throw new GraphQLError('Project not found', { extensions: { code: 'NOT_FOUND' } });
      }
      project.shareLink = undefined;
      await project.save();
      return { success: true, message: 'Share link removed successfully', project };
    },
  },

  Project: {
    id: (parent: ProjectParent) => String(parent._id),
    userId: (parent: ProjectParent) => String(parent.userId),
    sessionId: (parent: ProjectParent) => parent.sessionId ? String(parent.sessionId._id || parent.sessionId) : null,
    session: (parent: ProjectParent) => parent.sessionId || null,
    // All recording events under this project — newest first. The Session field
    // resolver (sessionResolvers.Session) handles date/field formatting.
    // NOTE: every count/find below MUST await (.exec()) — returning an unexecuted
    // Mongoose Query lets it be run twice across projects, throwing
    // "Query was already executed". Awaiting forces a fresh execution per call.
    sessions: (parent: ProjectParent) => Session.find({ projectId: parent._id }).sort({ date: -1, createdAt: -1 }).exec(),
    // Studio cover = the NEWEST recording that has a poster-frame thumbnail.
    // Returns a relative stream path the frontend prepends its API base to;
    // null → frontend uses a generated cover. Resolving live (not denormalized)
    // means deletes/new recordings are always reflected with no stale pointer.
    thumbnail: async (parent: ProjectParent) => {
      const rec = await Recording.findOne({ projectId: parent._id, thumbnail: { $exists: true, $ne: null } })
        .sort({ createdAt: -1 }).select('_id thumbnail').lean();
      return rec ? `/api/stream/thumbnail/${String(rec._id)}` : null;
    },
    recordingCount: (parent: ProjectParent) => Recording.countDocuments({ projectId: parent._id }).exec(),
    editCount: (parent: ProjectParent) => Edit.countDocuments({ projectId: parent._id }).exec(),
    exportCount: (parent: ProjectParent) => Export.countDocuments({ projectId: parent._id }).exec(),
    createdAt: (parent: ProjectParent) => parent.createdAt?.toISOString() || new Date().toISOString(),
    updatedAt: (parent: ProjectParent) => parent.updatedAt?.toISOString() || new Date().toISOString(),
    lastViewedAt: (parent: ProjectParent) => parent.lastViewedAt ? parent.lastViewedAt.toISOString() : null,
  },
};

export default projectResolvers;
