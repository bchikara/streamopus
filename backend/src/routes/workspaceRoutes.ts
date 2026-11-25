import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { sessionEntryIpLimiter, workspaceInviteLimiter } from '../middleware/rateLimit';
import {
  createInvite, createWorkspace, deleteInvite, deleteMember, getInvite, leave, listMembers, listWorkspaces, patchMember,
  postAccept, renameTo, switchTo, transfer,
} from '../controllers/workspaceController';

const router = Router();

// The invite link's page reads the invite before sign-in (the token is the secret); joining needs the account.
router.get('/invites/:token', sessionEntryIpLimiter, getInvite);
router.post('/invites/:token/accept', protect, fullAccountOnly, postAccept);

router.get('/', protect, listWorkspaces);
router.post('/', protect, fullAccountOnly, createWorkspace);
router.patch('/:id', protect, renameTo);
router.post('/:id/switch', protect, switchTo);
router.get('/:id/members', protect, listMembers);
router.post('/:id/invites', protect, fullAccountOnly, workspaceInviteLimiter, createInvite);
router.delete('/:id/invites/:inviteId', protect, deleteInvite);
router.patch('/:id/members/:userId', protect, patchMember);
router.delete('/:id/members/:userId', protect, deleteMember);
router.post('/:id/leave', protect, leave);
router.post('/:id/transfer', protect, transfer);

export default router;
