import express from 'express';
import { signup, signin, verifyEmail } from '../controllers/authController';
import { forgotPassword, resetPassword, deleteAccount } from '../controllers/passwordController';
import { requestEmailChange, confirmEmailChange } from '../controllers/emailChangeController';
import { resendVerification, logout, logoutEverywhere, getCurrentUser, refresh } from '../controllers/userSessionController';
import {
  signupValidation,
  signinValidation,
  emailValidation,
  resetPasswordValidation,
  addPasswordValidation,
  rejectInvalid,
} from '../middleware/validationMiddleware';
import { protect } from '../middleware/authMiddleware';
import { getSignInMethods, unlinkSignInMethod, addAccountPassword } from '../controllers/signInMethodsController';
import {
  signinLimiter,
  signupLimiter,
  passwordResetLimiter,
  emailVerificationLimiter,
  refreshLimiter,
  signinIpLimiter,
  emailIpLimiter,
  signupMailboxLimiter,
  accountSecurityLimiter,
} from '../middleware/rateLimit';

const router = express.Router();

// Public routes
router.post('/signup', signupLimiter, signupMailboxLimiter, signupValidation, rejectInvalid, signup);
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
router.delete('/account', protect, accountSecurityLimiter, deleteAccount);
router.post('/email-change', protect, accountSecurityLimiter, requestEmailChange);
router.post('/email-change/confirm', passwordResetLimiter, confirmEmailChange);
router.get('/sign-in-methods', protect, getSignInMethods);
router.delete('/identities/:provider/:providerId', protect, accountSecurityLimiter, unlinkSignInMethod);
router.post('/password', protect, accountSecurityLimiter, addPasswordValidation, rejectInvalid, addAccountPassword);

export default router;
