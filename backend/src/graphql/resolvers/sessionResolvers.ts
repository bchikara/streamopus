import { GraphQLError } from 'graphql';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import UserSessionScript from '../../models/UserSessionScript';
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
  projectId?: string;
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
    // @desc    Get script content for a session (user-specific)
    // @access  Private
    sessionScript: async (_: any, { id }: { id: string }, context: Context) => {
      try {
        console.log('📖 [GraphQL] GET script for session:', id, 'user:', context.user?.userId);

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

        // Find session to verify it exists
        const session = await Session.findById(id);

        if (!session) {
          console.log('❌ [GraphQL] Session not found:', id);
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Find user-specific script
        const userScript = await UserSessionScript.findOne({
          userId: context.user.userId,
          sessionId: id,
        });

        console.log('✅ [GraphQL] Script retrieved, length:', userScript?.script?.length || 0);

        // Return script content (empty string if not set)
        return userScript?.script || '';
      } catch (error: any) {
        console.error('❌ [GraphQL] Script fetch error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to fetch script', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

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
          // Map old status values to new ones for backward compatibility
          const statusMap: Record<string, string> = {
            'scheduled': 'scheduled',
            'live': 'active',        // 'live' maps to 'active'
            'completed': 'ended',    // 'completed' maps to 'ended'
            'cancelled': 'cancelled',
            'waiting': 'waiting',
            'active': 'active',
            'ended': 'ended'
          };

          const mappedStatus = statusMap[status];
          if (mappedStatus) {
            query.status = mappedStatus;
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

        // Allow access to session if:
        // 1. User is the creator/host
        // 2. User is accessing via invite link (we'll handle authorization in the frontend/middleware)
        // Note: For now, we allow authenticated users to view any session they have the ID for
        // This enables the invite link flow where guests can join sessions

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
          projectId,
        } = input;

        // Validate required fields
        if (!name || !date || !startTime || !endTime) {
          throw new GraphQLError(
            'Please provide all required fields (name, date, startTime, endTime)',
            { extensions: { code: 'BAD_USER_INPUT' } }
          );
        }

        // Validate projectId if provided
        if (projectId && !mongoose.Types.ObjectId.isValid(projectId)) {
          throw new GraphQLError('Invalid project ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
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
          projectId: projectId ? new mongoose.Types.ObjectId(projectId) : undefined,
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

        // If projectId provided, update the project's sessionId reference
        if (projectId) {
          // Check if project already has a session linked
          const project = await Project.findById(projectId);
          if (project) {
            if (project.sessionId && String(project.sessionId) !== String(session._id)) {
              console.warn(`⚠️  Project ${projectId} already linked to session ${project.sessionId}. Unlinking previous session...`);
              // Optional: Unlink the old session's projectId
              await Session.findByIdAndUpdate(project.sessionId, {
                $unset: { projectId: 1 }
              });
            }

            // Update project's sessionId reference
            await Project.findByIdAndUpdate(projectId, {
              sessionId: session._id,
            });
            console.log(`✅ Linked project ${projectId} to session ${session._id}`);
          }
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
          // Map old status values to new ones
          const statusMap: Record<string, 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled'> = {
            'scheduled': 'scheduled',
            'live': 'active',        // 'live' maps to 'active'
            'completed': 'ended',    // 'completed' maps to 'ended'
            'cancelled': 'cancelled',
            'waiting': 'waiting',
            'active': 'active',
            'ended': 'ended'
          };

          const mappedStatus = statusMap[status];
          if (!mappedStatus) {
            throw new GraphQLError('Invalid status', {
              extensions: { code: 'BAD_USER_INPUT' },
            });
          }
          session.status = mappedStatus;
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

    // @desc    Update session script content (user-specific)
    // @access  Private
    updateSessionScript: async (
      _: any,
      { id, content }: { id: string; content: string },
      context: Context
    ) => {
      try {
        console.log('💾 [GraphQL] POST script for session:', id, 'user:', context.user?.userId);
        console.log('💾 [GraphQL] Content length:', content?.length || 0);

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

        // Find session to verify it exists
        const session = await Session.findById(id);

        if (!session) {
          console.log('❌ [GraphQL] Session not found:', id);
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Upsert user-specific script (create if doesn't exist, update if exists)
        const userScript = await UserSessionScript.findOneAndUpdate(
          {
            userId: context.user.userId,
            sessionId: id,
          },
          {
            script: content || '',
          },
          {
            upsert: true, // Create if doesn't exist
            new: true, // Return updated document
            setDefaultsOnInsert: true,
          }
        );

        console.log('✅ [GraphQL] Script saved successfully, length:', userScript.script.length);

        return userScript.script;
      } catch (error: any) {
        console.error('❌ [GraphQL] Script save error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to save script', {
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

    // @desc    Start recording for a session
    // @access  Private
    startSessionRecording: async (_: any, { sessionId }: { sessionId: string }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        if (!mongoose.Types.ObjectId.isValid(sessionId)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        const session = await Session.findById(sessionId);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Update recording state
        session.recordingActive = true;
        session.recordingStartTime = new Date();

        // Ensure session has started
        if (!session.startedAt) {
          session.startedAt = new Date();
          session.status = 'active';
        }

        await session.save();

        console.log(`🔴 [Recording] Started for session ${sessionId} at ${session.recordingStartTime}`);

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
          startedAt: session.startedAt?.toISOString(),
          endedAt: session.endedAt?.toISOString(),
          recordingActive: session.recordingActive,
          recordingStartTime: session.recordingStartTime?.toISOString(),
          recordingEndTime: session.recordingEndTime?.toISOString(),
          participantEvents: session.participantEvents || [],
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };
      } catch (error: any) {
        console.error('Start recording error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to start recording', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Stop recording for a session
    // @access  Private
    stopSessionRecording: async (_: any, { sessionId }: { sessionId: string }, context: Context) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        if (!mongoose.Types.ObjectId.isValid(sessionId)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        const session = await Session.findById(sessionId);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Update recording state
        session.recordingActive = false;
        session.recordingEndTime = new Date();

        await session.save();

        console.log(`⏹️  [Recording] Stopped for session ${sessionId} at ${session.recordingEndTime}`);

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
          startedAt: session.startedAt?.toISOString(),
          endedAt: session.endedAt?.toISOString(),
          recordingActive: session.recordingActive,
          recordingStartTime: session.recordingStartTime?.toISOString(),
          recordingEndTime: session.recordingEndTime?.toISOString(),
          participantEvents: session.participantEvents || [],
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };
      } catch (error: any) {
        console.error('Stop recording error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to stop recording', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Track participant event (join/leave/reconnect/disconnect)
    // @access  Private
    trackParticipantEvent: async (
      _: any,
      { sessionId, participantId, event }: { sessionId: string; participantId: string; event: string },
      context: Context
    ) => {
      try {
        if (!context.user) {
          throw new GraphQLError('Not authenticated', {
            extensions: { code: 'UNAUTHENTICATED' },
          });
        }

        if (!mongoose.Types.ObjectId.isValid(sessionId)) {
          throw new GraphQLError('Invalid session ID', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        const session = await Session.findById(sessionId);

        if (!session) {
          throw new GraphQLError('Session not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Calculate session offset
        const now = new Date();
        const sessionStartTime = session.startedAt || now;
        const sessionOffset = now.getTime() - sessionStartTime.getTime();

        // Add participant event
        if (!session.participantEvents) {
          session.participantEvents = [];
        }

        session.participantEvents.push({
          participantId,
          event: event as 'joined' | 'left' | 'reconnected' | 'disconnected',
          timestamp: now,
          sessionOffset,
        });

        await session.save();

        console.log(`👤 [Participant] ${event} - ${participantId} at offset ${sessionOffset}ms`);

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
          startedAt: session.startedAt?.toISOString(),
          endedAt: session.endedAt?.toISOString(),
          recordingActive: session.recordingActive,
          recordingStartTime: session.recordingStartTime?.toISOString(),
          recordingEndTime: session.recordingEndTime?.toISOString(),
          participantEvents: session.participantEvents.map(evt => ({
            participantId: evt.participantId,
            event: evt.event,
            timestamp: evt.timestamp.toISOString(),
            sessionOffset: evt.sessionOffset,
          })),
          createdAt: session.createdAt?.toISOString(),
          updatedAt: session.updatedAt?.toISOString(),
        };
      } catch (error: any) {
        console.error('Track participant event error:', error);
        if (error instanceof GraphQLError) throw error;
        throw new GraphQLError('Failed to track participant event', {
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
    startedAt: (parent: any) => parent.startedAt?.toISOString ? parent.startedAt.toISOString() : parent.startedAt,
    endedAt: (parent: any) => parent.endedAt?.toISOString ? parent.endedAt.toISOString() : parent.endedAt,
    recordingActive: (parent: any) => parent.recordingActive || false,
    recordingStartTime: (parent: any) => parent.recordingStartTime?.toISOString ? parent.recordingStartTime.toISOString() : parent.recordingStartTime,
    recordingEndTime: (parent: any) => parent.recordingEndTime?.toISOString ? parent.recordingEndTime.toISOString() : parent.recordingEndTime,
    participantEvents: (parent: any) => {
      if (!parent.participantEvents) return [];
      return parent.participantEvents.map((evt: any) => ({
        participantId: evt.participantId,
        event: evt.event,
        timestamp: evt.timestamp?.toISOString ? evt.timestamp.toISOString() : evt.timestamp,
        sessionOffset: evt.sessionOffset,
      }));
    },
    // Note: script is now stored separately in UserSessionScript model, accessed via sessionScript query
    script: () => null, // Deprecated: use sessionScript(id) query instead
    createdAt: (parent: any) => parent.createdAt?.toISOString ? parent.createdAt.toISOString() : parent.createdAt,
    updatedAt: (parent: any) => parent.updatedAt?.toISOString ? parent.updatedAt.toISOString() : parent.updatedAt,
  },
};
