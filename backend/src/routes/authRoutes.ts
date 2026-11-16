import express from 'express';
import { signup, signin, verifyEmail } from '../controllers/authController';
import { forgotPassword, resetPassword, deleteAccount } from '../controllers/passwordController';
import { resendVerification, logout, logoutEverywhere, getCurrentUser, refresh } from '../controllers/userSessionController';
import {
  signupValidation,
  signinValidation,
  emailValidation,
  resetPasswordValidation,
  rejectInvalid,
} from '../middleware/validationMiddleware';
import { protect } from '../middleware/authMiddleware';
import {
  signinLimiter,
  signupLimiter,
  passwordResetLimiter,
  emailVerificationLimiter,
  refreshLimiter,
  signinIpLimiter,
  emailIpLimiter,
} from '../middleware/rateLimit';

const router = express.Router();

// Public routes
router.post('/signup', signupLimiter, signupValidation, rejectInvalid, signup);
router.post('/signin', signinIpLimiter, signinLimiter, signinValidation, rejectInvalid, signin);
router.get('/verify-email/:token', verifyEmail);
router.post('/resend-verification', emailIpLimiter, emailVerificationLimiter, emailValidation, rejectInvalid, resendVerification);
router.post('/forgot-password', emailIpLimiter, passwordResetLimiter, emailValidation, rejectInvalid, forgotPassword);
router.post('/reset-password', passwordResetLimiter, resetPasswordValidation, rejectInvalid, resetPassword);

// Protected routes (require authentication)
router.post('/refresh', refreshLimiter, refresh);
router.post('/logout', logout);
router.post('/logout-everywhere', protect, logoutEverywhere);
router.get('/me', protect, getCurrentUser);
router.delete('/account', protect, deleteAccount);

// Example of a route that requires email verification
// router.get('/some-protected-route', protect, requireEmailVerification, someController);

export default router;
