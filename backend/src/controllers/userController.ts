import { Request, Response } from 'express';
import { deleteAccountWithContents } from '../services/accountDeletion';
import { once } from 'events';
import { writeAccountExport } from '../services/accountExport';
import User from '../models/User';
import { UserProfileUpdate, ApiResponse } from '../types';
import { logger } from '../utils/logger';
import { cleanTermsUrl } from '../utils/recordingConsent';

/**
 * @desc    Get user profile
 * @route   GET /api/user/profile
 * @access  Private
 */
export const getProfile = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: 'Not authorized',
      } as ApiResponse);
      return;
    }

    const user = await User.findById(req.user.userId).select('-password');

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User not found',
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          picture: user.picture,
          bio: user.bio,
          provider: user.provider,
          emailVerified: user.emailVerified,
          website: user.website,
          twitter: user.twitter,
          instagram: user.instagram,
          linkedin: user.linkedin,
          youtube: user.youtube,
          tiktok: user.tiktok,
          facebook: user.facebook,
          recordingTermsUrl: user.recordingTermsUrl ?? null,
          useCase: user.useCase,
          teamSize: user.teamSize,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      },
    } as ApiResponse);
  } catch (error: unknown) {
    logger.error('Get profile error', error as Error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch profile',
      errors: [
        {
          field: 'general',
          message: 'Something went wrong on our side',
        },
      ],
    } as ApiResponse);
  }
};

/**
 * @desc    Update user profile
 * @route   PUT /api/user/profile
 * @access  Private
 */
export const updateProfile = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: 'Not authorized',
      } as ApiResponse);
      return;
    }

    const updateData: UserProfileUpdate = {};
    const allowedFields: (keyof UserProfileUpdate)[] = [
      'name',
      'bio',
      'website',
      'twitter',
      'instagram',
      'linkedin',
      'youtube',
      'tiktok',
      'facebook',
    ];

    // Only include allowed fields that are present in request body
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    });

    // The host's terms for guests, linked under the recording consent line.
    if (req.body.recordingTermsUrl !== undefined) {
      const terms = cleanTermsUrl(req.body.recordingTermsUrl);
      if (terms === undefined) {
        res.status(400).json({ success: false, message: 'Validation failed', errors: [{ field: 'recordingTermsUrl', message: 'Use a full https:// link' }] } as ApiResponse);
        return;
      }
      updateData.recordingTermsUrl = terms;
    }

    // Validate bio length
    if (updateData.bio && updateData.bio.length > 500) {
      res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: [
          { field: 'bio', message: 'Bio cannot exceed 500 characters' },
        ],
      } as ApiResponse);
      return;
    }

    // Update user
    const user = await User.findByIdAndUpdate(
      req.user.userId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      res.status(404).json({
        success: false,
        message: 'User not found',
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          picture: user.picture,
          bio: user.bio,
          provider: user.provider,
          emailVerified: user.emailVerified,
          website: user.website,
          twitter: user.twitter,
          instagram: user.instagram,
          linkedin: user.linkedin,
          youtube: user.youtube,
          tiktok: user.tiktok,
          facebook: user.facebook,
          recordingTermsUrl: user.recordingTermsUrl ?? null,
          useCase: user.useCase,
          teamSize: user.teamSize,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      },
    } as ApiResponse);
  } catch (error: unknown) {
    logger.error('Update profile error', error as Error);
    res.status(500).json({
      success: false,
      message: 'Failed to update profile',
      errors: [
        {
          field: 'general',
          message: 'Something went wrong on our side',
        },
      ],
    } as ApiResponse);
  }
};

/**
 * @desc    Delete user account
 * @route   DELETE /api/user/profile
 * @access  Private
 */
export const deleteAccount = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: 'Not authorized',
      } as ApiResponse);
      return;
    }

    const result = await deleteAccountWithContents(String(req.user.userId));

    if (!result) {
      res.status(404).json({
        success: false,
        message: 'User not found',
      } as ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      message: 'Account deleted successfully',
    } as ApiResponse);
  } catch (error: unknown) {
    logger.error('Delete account error', error as Error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete account',
      errors: [
        {
          field: 'general',
          message: 'Something went wrong on our side',
        },
      ],
    } as ApiResponse);
  }
};

/** Writes one chunk, waiting while the connection is full; throws when the browser has gone. */
async function send(res: Response, chunk: string): Promise<void> {
  if (res.destroyed) throw new Error('Export download closed by the browser');
  if (!res.write(chunk)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
}

/**
 * @desc    Download everything this account holds as JSON, streamed one collection at a time (files as 7-day links)
 * @route   GET /api/user/export
 * @access  Private
 */
export const exportData = async (req: Request, res: Response): Promise<void> => {
  let started = false;
  try {
    const found = req.user ? await writeAccountExport(String(req.user.userId), async (chunk) => {
      if (!started) {
        started = true;
        res.status(200);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="cue-data-${new Date().toISOString().slice(0, 10)}.json"`);
      }
      await send(res, chunk);
    }) : false;
    if (!found) { res.status(404).json({ success: false, message: 'User not found' }); return; }
    res.end();
  } catch (error: unknown) {
    logger.error('Data export error', error as Error);
    // Once the file has started, a cut-off download is the only signal left; the browser sees a failed download.
    if (started) res.destroy(); else res.status(500).json({ success: false, message: 'Could not prepare your data. Try again.' });
  }
};
