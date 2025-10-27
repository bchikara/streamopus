import { GraphQLError } from 'graphql';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import { Project } from '../../models/Project';

interface Context {
  user: any | null;
}

interface CreateSessionInput {
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone?: string;
  description?: string;
  invitees?: Array<{
    email: string;
    role: string;
  }>;
  preRecordedContent?: boolean;
  audienceRegistration?: boolean;
  liveStreamDestinations?: boolean;
}

interface UpdateSessionInput {
  name?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  timezone?: string;
  description?: string;
  invitees?: Array<{
    email: string;
    role: string;
  }>;
  preRecordedContent?: boolean;
  audienceRegistration?: boolean;
  liveStreamDestinations?: boolean;
  status?: string;
  projectId?: string;
}

interface SessionsFilterInput {
  status?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  page?: number;
}

export const sessionResolvers = {
  Query: {
    // @desc    Get sessions for the authenticated user (alias for mySessions)
    // @access  Private
    mySessions: async (_: any, __: any, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Get all sessions for the user, sorted by date
        const sessions = await Session.find({ userId: context.user.userId })
          .sort({ date: 1, createdAt: -1 });

        console.log(`📋 Returning ${sessions.length} sessions`);

        return sessions.map((session) => {
          console.log('📅 Session date from DB:', session.date, 'Type:', typeof session.date);
          const dateString = session.date.toISOString();
          console.log('📅 Date as ISO string:', dateString);
          return {
            id: String(session._id),
            userId: session.userId.toString(),
            name: session.name,
            date: dateString,
            startTime: session.startTime,
            endTime: session.endTime,
            timezone: session.timezone,
            description: session.description,
            invitees: session.invitees,
            preRecordedContent: session.preRecordedContent,
            audienceRegistration: session.audienceRegistration,
            liveStreamDestinations: session.liveStreamDestinations,
            status: session.status,
            createdAt: session.createdAt?.toISOString(),
            updatedAt: session.updatedAt?.toISOString(),
          };
        });
      } catch (error: any) {
        console.error('My sessions fetch error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to fetch sessions', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Get all sessions for the authenticated user
    // @access  Private
    sessions: async (_: any, { filter }: { filter?: SessionsFilterInput }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        const { status, startDate, endDate, limit = 50, page = 1 } = filter || {};

        // Build query
        const query: any = { userId: context.user.userId };

        // Filter by status if provided
        if (status) {
          const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
          if (validStatuses.includes(status)) {
            query.status = status;
          }
        }

        // Filter by date range if provided
        if (startDate || endDate) {
          query.date = {};
          if (startDate) {
            query.date.$gte = new Date(startDate);
          }
          if (endDate) {
            query.date.$lte = new Date(endDate);
          }
        }

        // Calculate pagination
        const limitNum = Math.min(limit, 100); // Cap at 100
        const pageNum = Math.max(page, 1); // Minimum page 1
        const skip = (pageNum - 1) * limitNum;

        // Get sessions with pagination
        const sessions = await Session.find(query)
          .sort({ date: 1, createdAt: -1 })
          .limit(limitNum)
          .skip(skip);

        // Get total count for pagination
        const total = await Session.countDocuments(query);

        return {
          sessions: sessions.map((session) => ({
            id: String(session._id),
            userId: session.userId.toString(),
            name: session.name,
            date: session.date.toISOString(),
            startTime: session.startTime,
            endTime: session.endTime,
            timezone: session.timezone,
            description: session.description,
            invitees: session.invitees,
            preRecordedContent: session.preRecordedContent,
            audienceRegistration: session.audienceRegistration,
            liveStreamDestinations: session.liveStreamDestinations,
            status: session.status,
            createdAt: session.createdAt?.toISOString(),
            updatedAt: session.updatedAt?.toISOString(),
          })),
          pagination: {
            total,
            page: pageNum,
            limit: limitNum,
            pages: Math.ceil(total / limitNum),
          },
        };
      } catch (error: any) {
        console.error('Sessions fetch error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to fetch sessions', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Get a single session by ID
    // @access  Private
    session: async (_: any, { id }: { id: string }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Validate ObjectId
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find session
        const session = await Session.findById(id);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Check if session belongs to the user
        if (session.userId.toString() !== context.user.userId.toString()) {
          throw new GraphQLError('Not authorized to access this session', {
            extensions: { code: 'FORBIDDEN' },
          });
        }

        return {
          id: String(session._id),
          userId: session.userId.toString(),
          name: session.name,
          date: session.date.toISOString(),
          startTime: session.startTime,
          endTime: session.endTime,
          timezone: session.timezone,
          description: session.description,
          invitees: session.invitees,
          preRecordedContent: session.preRecordedContent,
          audienceRegistration: session.audienceRegistration,
          liveStreamDestinations: session.liveStreamDestinations,
          status: session.status,
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };
      } catch (error: any) {
        console.error('Session fetch error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to fetch session', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },

  Mutation: {
    // @desc    Create a new session
    // @access  Private
    createSession: async (_: any, { input }: { input: CreateSessionInput }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        const {
          name,
          date,
          startTime,
          endTime,
          timezone,
          description,
          invitees,
          preRecordedContent,
          audienceRegistration,
          liveStreamDestinations,
        } = input;

        // Validate required fields
        if (!name || !date || !startTime || !endTime) {
          throw new GraphQLError(
            'Please provide all required fields (name, date, startTime, endTime)',
            { extensions: { code: 'BAD_USER_INPUT' } }
          );
        }

        // Validate date format
        console.log('📅 Creating session with date:', date);
        const sessionDate = new Date(date);
        console.log('📅 Parsed date object:', sessionDate);
        console.log('📅 Date timestamp:', sessionDate.getTime());
        if (isNaN(sessionDate.getTime())) {
          console.error('❌ Invalid date format received:', date);
          throw new GraphQLError('Invalid date format', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Validate invitees if provided
        if (invitees && Array.isArray(invitees)) {
          for (const invitee of invitees) {
            if (!invitee.email || !invitee.role) {
              throw new GraphQLError('Each invitee must have an email and role', {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }

            // Validate email format
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(invitee.email)) {
              throw new GraphQLError(`Invalid email address: ${invitee.email}`, {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }

            // Validate role
            const validRoles = ['guest', 'audience', 'producer'];
            if (!validRoles.includes(invitee.role)) {
              throw new GraphQLError(`Invalid role: ${invitee.role}`, {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }
          }
        }

        // Create session
        const session = await Session.create({
          userId: context.user.userId,
          name,
          date: sessionDate,
          startTime,
          endTime,
          timezone: timezone || 'America/New_York',
          description,
          invitees: invitees || [],
          preRecordedContent: preRecordedContent || false,
          audienceRegistration: audienceRegistration || false,
          liveStreamDestinations: liveStreamDestinations || false,
          status: 'scheduled',
        });

        return {
          id: String(session._id),
          userId: session.userId.toString(),
          name: session.name,
          date: session.date.toISOString(),
          startTime: session.startTime,
          endTime: session.endTime,
          timezone: session.timezone,
          description: session.description,
          invitees: session.invitees,
          preRecordedContent: session.preRecordedContent,
          audienceRegistration: session.audienceRegistration,
          liveStreamDestinations: session.liveStreamDestinations,
          status: session.status,
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };
      } catch (error: any) {
        console.error('Session creation error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to create session', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Update a session
    // @access  Private
    updateSession: async (
      _: any,
      { id, input }: { id: string; input: UpdateSessionInput },
      context: Context
    ) => {
      try {
        console.log('🔄 UPDATE_SESSION called with id:', id, 'input:', input);

        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Validate ObjectId
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find session
        const session = await Session.findById(id);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Check if session belongs to the user
        if (session.userId.toString() !== context.user.userId.toString()) {
          throw new GraphQLError('Not authorized to update this session', {
            extensions: { code: 'FORBIDDEN' },
          });
        }

        const {
          name,
          date,
          startTime,
          endTime,
          timezone,
          description,
          invitees,
          preRecordedContent,
          audienceRegistration,
          liveStreamDestinations,
          status,
          projectId,
        } = input;

        // Validate date if provided
        if (date) {
          const sessionDate = new Date(date);
          if (isNaN(sessionDate.getTime())) {
            throw new GraphQLError('Invalid date format', {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }
          session.date = sessionDate;
        }

        // Validate invitees if provided
        if (invitees && Array.isArray(invitees)) {
          for (const invitee of invitees) {
            if (!invitee.email || !invitee.role) {
              throw new GraphQLError('Each invitee must have an email and role', {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }

            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(invitee.email)) {
              throw new GraphQLError(`Invalid email address: ${invitee.email}`, {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }

            const validRoles = ['guest', 'audience', 'producer'];
            if (!validRoles.includes(invitee.role)) {
              throw new GraphQLError(`Invalid role: ${invitee.role}`, {
                extensions: { code: 'BAD_USER_INPUT' },
              });
            }
          }
          session.invitees = invitees as Array<{ email: string; role: 'guest' | 'audience' | 'producer' }>;
        }

        // Validate status if provided
        if (status) {
          const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
          if (!validStatuses.includes(status)) {
            throw new GraphQLError('Invalid status', {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }
          session.status = status as 'scheduled' | 'live' | 'completed' | 'cancelled';
        }

        // Update fields
        if (name !== undefined) session.name = name;
        if (startTime !== undefined) session.startTime = startTime;
        if (endTime !== undefined) session.endTime = endTime;
        if (timezone !== undefined) session.timezone = timezone;
        if (description !== undefined) session.description = description;
        if (preRecordedContent !== undefined) session.preRecordedContent = preRecordedContent;
        if (audienceRegistration !== undefined)
          session.audienceRegistration = audienceRegistration;
        if (liveStreamDestinations !== undefined)
          session.liveStreamDestinations = liveStreamDestinations;
        if (projectId !== undefined) {
          session.projectId = projectId ? new mongoose.Types.ObjectId(projectId) : undefined;

          // Also update the project's sessionId
          if (projectId) {
            await Project.findByIdAndUpdate(projectId, {
              sessionId: session._id,
            });
          }
        }

        // Save updated session
        await session.save();

        const result = {
          id: String(session._id),
          userId: session.userId.toString(),
          name: session.name,
          date: session.date.toISOString(),
          startTime: session.startTime,
          endTime: session.endTime,
          timezone: session.timezone,
          description: session.description,
          invitees: session.invitees,
          preRecordedContent: session.preRecordedContent,
          audienceRegistration: session.audienceRegistration,
          liveStreamDestinations: session.liveStreamDestinations,
          status: session.status,
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };

        console.log('✅ UPDATE_SESSION returning:', result);
        return result;
      } catch (error: any) {
        console.error('Session update error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to update session', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Delete a session
    // @access  Private
    deleteSession: async (_: any, { id }: { id: string }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        // Validate ObjectId
        if (!mongoose.Types.ObjectId.isValid(id)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Find session
        const session = await Session.findById(id);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Check if session belongs to the user
        if (session.userId.toString() !== context.user.userId.toString()) {
          throw new GraphQLError('Not authorized to delete this session', {
            extensions: { code: 'FORBIDDEN' },
          });
        }

        // Nullify sessionId in any projects that reference this session
        await Project.updateMany(
          { sessionId: id },
          { $unset: { sessionId: 1 } }
        );

        // Delete session
        await Session.findByIdAndDelete(id);

        return {
          success: true,
          message: 'Session deleted successfully',
        };
      } catch (error: any) {
        console.error('Session deletion error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to delete session', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },

  Session: {
    id: (parent: any) => parent.id || String(parent._id),
    userId: (parent: any) => parent.userId ? String(parent.userId) : parent.userId,
    projectId: (parent: any) => parent.projectId ? String(parent.projectId._id || parent.projectId) : null,
    project: (parent: any) => parent.projectId || null,
    date: (parent: any) => parent.date?.toISOString ? parent.date.toISOString() : parent.date,
    createdAt: (parent: any) => parent.createdAt?.toISOString ? parent.createdAt.toISOString() : parent.createdAt,
    updatedAt: (parent: any) => parent.updatedAt?.toISOString ? parent.updatedAt.toISOString() : parent.updatedAt,
  },
};
