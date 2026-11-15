import express from 'express';
import { getProfile, updateProfile, deleteAccount, exportData } from '../controllers/userController';
import { protect } from '../middleware/authMiddleware';

const router = express.Router();

// All user routes require authentication
router.use(protect);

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
