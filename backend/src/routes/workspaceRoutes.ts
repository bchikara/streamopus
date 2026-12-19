import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { sessionEntryIpLimiter, workspaceInviteLimiter } from '../middleware/rateLimit';
import {
  createInvite, createWorkspace, deleteInvite, deleteMember, getInvite, getMeetingPolicy, leave, listMembers, listWorkspaces, patchMember,
  patchSettings, putMeetingPolicy, postAccept, renameTo, switchTo, transfer,
} from '../controllers/workspaceController';
import { getWorkspaceActivity } from '../controllers/activityController';
import { getChatWords, putChatWords } from '../controllers/takeChatController';
import { getAudit, getAuditCsv } from '../controllers/auditController';
import { auditExportLimiter, ssoAdminLimiter, ssoVerifyLimiter } from '../middleware/teamTrustLimits';
import { requireSudo } from '../middleware/requireSudo';
import {
  deleteSso, deleteSsoDomain, getSso, patchSsoDomain, postSsoDomain, postSsoEnabled, postSsoTest, postSsoVerify, putSso,
  postSamlRefresh, getScim, postScimToken, deleteScimToken,
} from '../controllers/ssoController';
import { scimTokenLimiter } from '../middleware/scimLimits';

const router = Router();

// The invite link's page reads the invite before sign-in (the token is the secret); joining needs the account.
router.get('/invites/:token', sessionEntryIpLimiter, getInvite);
router.post('/invites/:token/accept', sessionEntryIpLimiter, protect, fullAccountOnly, postAccept);

router.get('/', protect, listWorkspaces);
router.post('/', protect, fullAccountOnly, createWorkspace);
router.patch('/:id', protect, renameTo);
router.post('/:id/switch', protect, switchTo);
router.get('/:id/members', protect, listMembers);
router.patch('/:id/settings', protect, patchSettings);
router.get('/:id/activity', protect, getWorkspaceActivity);
// Audit log (adv-audit-logs): owners and admins; read and export only, no route edits or deletes a line.
router.get('/:id/audit', protect, fullAccountOnly, getAudit);
router.get('/:id/audit.csv', protect, fullAccountOnly, auditExportLimiter, getAuditCsv);
// Meeting rules (tracker mtg-admin-privacy): members read, owners and admins change; every change audited.
router.get('/:id/meeting-policy', protect, getMeetingPolicy);
router.put('/:id/meeting-policy', protect, fullAccountOnly, putMeetingPolicy);
// Stream chat blocked words: members read, owners and admins change.
router.get('/:id/chat-words', protect, getChatWords);
router.put('/:id/chat-words', protect, fullAccountOnly, putChatWords);
// Single sign-on (adv-sso): owners and admins read, the owner changes; who may sign in needs a fresh password (sudo).
router.get('/:id/sso', protect, fullAccountOnly, getSso);
router.put('/:id/sso', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, putSso);
router.delete('/:id/sso', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, deleteSso);
router.post('/:id/sso/test', protect, fullAccountOnly, ssoAdminLimiter, postSsoTest);
router.post('/:id/sso/enabled', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, postSsoEnabled);
router.post('/:id/sso/domains', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, postSsoDomain);
router.post('/:id/sso/domains/:domainId/verify', protect, fullAccountOnly, ssoVerifyLimiter, ...requireSudo, postSsoVerify);
router.patch('/:id/sso/domains/:domainId', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, patchSsoDomain);
router.delete('/:id/sso/domains/:domainId', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, deleteSsoDomain);
router.post('/:id/sso/saml/refresh', protect, fullAccountOnly, ssoAdminLimiter, ...requireSudo, postSamlRefresh);
// SCIM provisioning token (adv-sso): made, rotated and revoked by the owner after confirming their password.
router.get('/:id/scim', protect, fullAccountOnly, getScim);
router.post('/:id/scim/token', protect, fullAccountOnly, scimTokenLimiter, ...requireSudo, postScimToken);
router.delete('/:id/scim/token', protect, fullAccountOnly, scimTokenLimiter, ...requireSudo, deleteScimToken);
router.post('/:id/invites', protect, fullAccountOnly, requireActive('invite', PAYER.workspaceParam), workspaceInviteLimiter, createInvite);
router.delete('/:id/invites/:inviteId', protect, deleteInvite);
router.patch('/:id/members/:userId', protect, patchMember);
router.delete('/:id/members/:userId', protect, deleteMember);
router.post('/:id/leave', protect, leave);
router.post('/:id/transfer', protect, transfer);

export default router;
