import express from 'express';
import { signup, signin, verifyEmail } from '../controllers/authController';
import { forgotPassword, resetPassword, deleteAccount } from '../controllers/passwordController';
import { requestEmailChange, confirmEmailChange } from '../controllers/emailChangeController';
import { resendVerification, logout, logoutEverywhere, getCurrentUser, refresh, getViewAs, postViewAsEnd } from '../controllers/userSessionController';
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
  twoStepCodeLimiter,
  twoStepIpLimiter,
  twoStepSettingsLimiter,
  twoStepPrefLimiter,
} from '../middleware/rateLimit';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { optionalAuth } from '../middleware/authMiddleware';
import { ssoCallbackLimiter, ssoStartLimiter } from '../middleware/teamTrustLimits';
import { getSamlMetadata, postSamlAcs, postSsoCallback, postSsoStart } from '../controllers/ssoController';
import { requireSudo } from '../middleware/requireSudo';
import {
  deleteDevices, deleteSignIn, getPending, getSignIns, getTwoStep, patchTwoStep, postDisable, postEnable, postRecoveryCodes, postSetup, postVerify,
} from '../controllers/twoStepController';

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
// Staff "view as" (services/admin/viewAs.ts): the banner's status, and the way out.
router.get('/view-as', getViewAs);
router.post('/view-as/end', refreshLimiter, postViewAsEnd);
router.delete('/account', protect, accountSecurityLimiter, deleteAccount);
router.post('/email-change', protect, accountSecurityLimiter, requestEmailChange);
router.post('/email-change/confirm', passwordResetLimiter, confirmEmailChange);
router.get('/sign-in-methods', protect, getSignInMethods);
router.delete('/identities/:provider/:providerId', protect, accountSecurityLimiter, unlinkSignInMethod);
router.post('/password', protect, accountSecurityLimiter, addPasswordValidation, rejectInvalid, addAccountPassword);

// Two-step sign-in (services/twoStep/). verify finishes a sign-in that waits for its code; the rest is Settings > Sign-in & security.
router.get('/two-step/pending', getPending);
router.post('/two-step/verify', twoStepIpLimiter, twoStepCodeLimiter, postVerify);
router.get('/two-step', protect, fullAccountOnly, getTwoStep);
router.post('/two-step/setup', protect, fullAccountOnly, ...requireSudo, postSetup);
router.post('/two-step/enable', protect, fullAccountOnly, twoStepSettingsLimiter, postEnable);
router.post('/two-step/disable', protect, fullAccountOnly, twoStepSettingsLimiter, ...requireSudo, postDisable);
router.post('/two-step/recovery-codes', protect, fullAccountOnly, twoStepSettingsLimiter, ...requireSudo, postRecoveryCodes);
router.patch('/two-step', protect, fullAccountOnly, twoStepPrefLimiter, patchTwoStep);
router.delete('/two-step/devices', protect, fullAccountOnly, deleteDevices);
router.get('/sign-ins', protect, fullAccountOnly, getSignIns);
router.delete('/sign-ins/:id', protect, fullAccountOnly, accountSecurityLimiter, deleteSignIn);

// Workspace single sign-on (adv-sso, services/sso/). The callback reads the signed-in person only for an owner's test sign-in.
router.post('/sso/start', ssoStartLimiter, postSsoStart);
router.post('/sso/callback', ssoCallbackLimiter, optionalAuth, postSsoCallback);
// SAML (services/sso/saml.ts): the SP metadata the IdP imports, and the ACS it posts the response to (cross-site, no sign-in cookie read).
router.get('/sso/saml/:workspaceId/metadata', ssoStartLimiter, getSamlMetadata);
router.post('/sso/saml/:workspaceId/acs', ssoCallbackLimiter, postSamlAcs);

export default router;
