import express, { Request, Response } from 'express';
import Session, { ISession } from '../models/Session';
import { protect } from '../middleware/authMiddleware';
import mongoose from 'mongoose';

const router = express.Router();

// @route   POST /api/sessions
// @desc    Create a new session
// @access  Private
router.post('/', protect, async (req: Request, res: Response) => {
  try {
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
    } = req.body;

    // Validate required fields
    if (!name || !date || !startTime || !endTime) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields (name, date, startTime, endTime)',
      });
    }

    // Validate date format
    const sessionDate = new Date(date);
    if (isNaN(sessionDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format',
      });
    }

    // Validate invitees if provided
    if (invitees && Array.isArray(invitees)) {
      for (const invitee of invitees) {
        if (!invitee.email || !invitee.role) {
          return res.status(400).json({
            success: false,
            message: 'Each invitee must have an email and role',
          });
        }

        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(invitee.email)) {
          return res.status(400).json({
            success: false,
            message: `Invalid email address: ${invitee.email}`,
          });
        }

        // Validate role
        const validRoles = ['guest', 'audience', 'producer'];
        if (!validRoles.includes(invitee.role)) {
          return res.status(400).json({
            success: false,
            message: `Invalid role: ${invitee.role}`,
          });
        }
      }
    }

    // Create session
    const session = await Session.create({
      userId: req.user?.userId,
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

    return res.status(201).json({
      success: true,
      message: 'Session created successfully',
      session,
    });
  } catch (error) {
    console.error('Session creation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create session',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// @route   GET /api/sessions
// @desc    Get all sessions for the authenticated user
// @access  Private
router.get('/', protect, async (req: Request, res: Response) => {
  try {
    const { status, startDate, endDate, limit = 50, page = 1 } = req.query;

    // Build query
    const query: any = { userId: req.user?.userId };

    // Filter by status if provided
    if (status && typeof status === 'string') {
      const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
      if (validStatuses.includes(status)) {
        query.status = status;
      }
    }

    // Filter by date range if provided
    if (startDate || endDate) {
      query.date = {};
      if (startDate) {
        query.date.$gte = new Date(startDate as string);
      }
      if (endDate) {
        query.date.$lte = new Date(endDate as string);
      }
    }

    // Calculate pagination
    const limitNum = parseInt(limit as string) || 50;
    const pageNum = parseInt(page as string) || 1;
    const skip = (pageNum - 1) * limitNum;

    // Get sessions with pagination
    const sessions = await Session.find(query)
      .sort({ date: 1, createdAt: -1 })
      .limit(limitNum)
      .skip(skip);

    // Get total count for pagination
    const total = await Session.countDocuments(query);

    return res.status(200).json({
      success: true,
      sessions,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    console.error('Sessions fetch error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch sessions',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// @route   GET /api/sessions/:id
// @desc    Get a single session by ID
// @access  Private
router.get('/:id', protect, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid session ID',
      });
    }

    // Find session
    const session = await Session.findById(id);

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found',
      });
    }

    // Check if session belongs to the user
    if (session.userId.toString() !== req.user?.userId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to access this session',
      });
    }

    return res.status(200).json({
      success: true,
      session,
    });
  } catch (error) {
    console.error('Session fetch error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch session',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// @route   PUT /api/sessions/:id
// @desc    Update a session
// @access  Private
router.put('/:id', protect, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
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
    } = req.body;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid session ID',
      });
    }

    // Find session
    const session = await Session.findById(id);

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found',
      });
    }

    // Check if session belongs to the user
    if (session.userId.toString() !== req.user?.userId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this session',
      });
    }

    // Validate date if provided
    if (date) {
      const sessionDate = new Date(date);
      if (isNaN(sessionDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid date format',
        });
      }
      session.date = sessionDate;
    }

    // Validate invitees if provided
    if (invitees && Array.isArray(invitees)) {
      for (const invitee of invitees) {
        if (!invitee.email || !invitee.role) {
          return res.status(400).json({
            success: false,
            message: 'Each invitee must have an email and role',
          });
        }

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(invitee.email)) {
          return res.status(400).json({
            success: false,
            message: `Invalid email address: ${invitee.email}`,
          });
        }

        const validRoles = ['guest', 'audience', 'producer'];
        if (!validRoles.includes(invitee.role)) {
          return res.status(400).json({
            success: false,
            message: `Invalid role: ${invitee.role}`,
          });
        }
      }
      session.invitees = invitees;
    }

    // Validate status if provided
    if (status) {
      const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid status',
        });
      }
      session.status = status;
    }

    // Update fields
    if (name) session.name = name;
    if (startTime) session.startTime = startTime;
    if (endTime) session.endTime = endTime;
    if (timezone) session.timezone = timezone;
    if (description !== undefined) session.description = description;
    if (preRecordedContent !== undefined) session.preRecordedContent = preRecordedContent;
    if (audienceRegistration !== undefined) session.audienceRegistration = audienceRegistration;
    if (liveStreamDestinations !== undefined) session.liveStreamDestinations = liveStreamDestinations;

    // Save updated session
    await session.save();

    return res.status(200).json({
      success: true,
      message: 'Session updated successfully',
      session,
    });
  } catch (error) {
    console.error('Session update error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update session',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// @route   DELETE /api/sessions/:id
// @desc    Delete a session
// @access  Private
router.delete('/:id', protect, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid session ID',
      });
    }

    // Find session
    const session = await Session.findById(id);

    if (!session) {
      return res.status(404).json({
        success: false,
        message: 'Session not found',
      });
    }

    // Check if session belongs to the user
    if (session.userId.toString() !== req.user?.userId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this session',
      });
    }

    // Delete session
    await Session.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: 'Session deleted successfully',
    });
  } catch (error) {
    console.error('Session deletion error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete session',
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
