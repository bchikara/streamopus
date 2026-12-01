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
// Meeting rules (tracker mtg-admin-privacy): members read, owners and admins change; every change audited.
router.get('/:id/meeting-policy', protect, getMeetingPolicy);
router.put('/:id/meeting-policy', protect, fullAccountOnly, putMeetingPolicy);
// Stream chat blocked words: members read, owners and admins change.
router.get('/:id/chat-words', protect, getChatWords);
router.put('/:id/chat-words', protect, fullAccountOnly, putChatWords);
router.post('/:id/invites', protect, fullAccountOnly, workspaceInviteLimiter, createInvite);
router.delete('/:id/invites/:inviteId', protect, deleteInvite);
router.patch('/:id/members/:userId', protect, patchMember);
router.delete('/:id/members/:userId', protect, deleteMember);
router.post('/:id/leave', protect, leave);
router.post('/:id/transfer', protect, transfer);

export default router;
