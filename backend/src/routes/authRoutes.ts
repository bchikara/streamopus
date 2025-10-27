import express from 'express';
import {
  signup,
  signin,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  logout,
  getCurrentUser,
} from '../controllers/authController';
import {
  signupValidation,
  signinValidation,
  emailValidation,
  resetPasswordValidation,
} from '../middleware/validationMiddleware';
import { protect, requireEmailVerification } from '../middleware/authMiddleware';

const router = express.Router();

// Public routes
router.post('/signup', signupValidation, signup);
router.post('/signin', signinValidation, signin);
router.get('/verify-email/:token', verifyEmail);
router.post('/resend-verification', emailValidation, resendVerification);
router.post('/forgot-password', emailValidation, forgotPassword);
router.post('/reset-password', resetPasswordValidation, resetPassword);

// Protected routes (require authentication)
router.post('/logout', protect, logout);
router.get('/me', protect, getCurrentUser);

// Example of a route that requires email verification
// router.get('/some-protected-route', protect, requireEmailVerification, someController);

export default router;
