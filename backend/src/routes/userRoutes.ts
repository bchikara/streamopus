import express from 'express';
import { getProfile, updateProfile, deleteAccount, exportData } from '../controllers/userController';
import { protect } from '../middleware/authMiddleware';
import { avatarUpload, removeAvatar, serveAvatar, uploadAvatar } from '../controllers/avatarController';

const router = express.Router();

/** GET /api/user/avatar/:file: a profile photo (public: guests and the stream show it). */
router.get('/avatar/:file', serveAvatar);

// All other user routes require authentication
router.use(protect);

/** POST /api/user/avatar (multipart 'file'): set your profile photo. DELETE removes it. */
router.post('/avatar', avatarUpload, uploadAvatar);
router.delete('/avatar', removeAvatar);

/**
 * @route   GET /api/user/profile
 * @desc    Get current user profile
 * @access  Private
 */
router.get('/profile', getProfile);

/**
 * @route   PUT /api/user/profile
 * @desc    Update user profile
 * @access  Private
 */
router.put('/profile', updateProfile);

/**
 * @route   DELETE /api/user/profile
 * @desc    Delete user account
 * @access  Private
 */
router.delete('/profile', deleteAccount);

/** GET /api/user/export: everything this account owns, as a JSON download. */
router.get('/export', exportData);

export default router;
