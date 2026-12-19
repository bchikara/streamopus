// Standalone check for the workspace permission matrix and seat limits (utils/workspaceRoles.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/workspace-roles.check.ts
//
// Asserts: every role x action of the matrix; who may add, change and remove whom (admins manage
// editors and viewers, only the owner touches admins, nobody changes the owner); leaving and
// transferring; seats counted with waiting invites, refused at the limit only when enforced, and the
// free plan's single teammate next to its single producer seat (config/plans.ts).

import { PLANS } from '../../config/plans';
import {
  can, canChangeMember, canLeave, canTransfer, seatsUsed, seatVerdict, WORKSPACE_ROLES,
  type WorkspaceAction, type WorkspaceRole,
} from '../workspaceRoles';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const MATRIX: Record<WorkspaceRole, Record<WorkspaceAction, boolean>> = {
  owner: { view: true, comment: true, edit: true, members: true, billing: true, own: true },
  admin: { view: true, comment: true, edit: true, members: true, billing: true, own: false },
  editor: { view: true, comment: true, edit: true, members: false, billing: false, own: false },
  viewer: { view: true, comment: true, edit: false, members: false, billing: false, own: false },
};
for (const role of WORKSPACE_ROLES) {
  for (const [action, want] of Object.entries(MATRIX[role]) as Array<[WorkspaceAction, boolean]>) {
    t(`${role} ${want ? 'may' : 'may not'} ${action}`, can(role, action) === want);
  }
}
t('not a member may do nothing', (['view', 'comment', 'edit', 'members', 'billing', 'own'] as WorkspaceAction[]).every((a) => !can(null, a)));

// Who may change whom (actor, target (null = invite), next (null = remove)).
t('owner invites an admin', canChangeMember('owner', null, 'admin').ok);
t('admin invites an editor', canChangeMember('admin', null, 'editor').ok);
t('admin invites a viewer', canChangeMember('admin', null, 'viewer').ok);
t('admin may not invite an admin', !canChangeMember('admin', null, 'admin').ok);
t('admin may not demote an admin', !canChangeMember('admin', 'admin', 'editor').ok);
t('admin may not remove an admin', !canChangeMember('admin', 'admin', null).ok);
t('owner removes an admin', canChangeMember('owner', 'admin', null).ok);
t('admin removes an editor', canChangeMember('admin', 'editor', null).ok);
t('admin turns an editor into a viewer', canChangeMember('admin', 'editor', 'viewer').ok);
t('editor may not invite', !canChangeMember('editor', null, 'viewer').ok);
t('viewer may not remove anyone', !canChangeMember('viewer', 'editor', null).ok);
const ownerTarget = canChangeMember('owner', 'owner', 'editor');
t('nobody changes the owner (403)', !ownerTarget.ok && ownerTarget.status === 403);
t('nobody removes the owner', !canChangeMember('admin', 'owner', null).ok);
const toOwner = canChangeMember('owner', 'editor', 'owner');
t('owner is not given by a role change (400)', !toOwner.ok && toOwner.status === 400);

t('an editor may leave', canLeave('editor', false).ok);
t('a viewer may leave', canLeave('viewer', false).ok);
t('the owner may not leave a team without transferring', !canLeave('owner', false).ok);
t('nobody leaves their own personal workspace', !canLeave('owner', true).ok);
t('someone not in it cannot leave', !canLeave(null, false).ok);

t('owner transfers to an editor', canTransfer('owner', 'editor', false).ok);
t('admin may not transfer', !canTransfer('admin', 'editor', false).ok);
t('transfer needs a member', !canTransfer('owner', null, false).ok);
t('a personal workspace is not transferred', !canTransfer('owner', 'admin', true).ok);

// Seats: teammates besides the owner, waiting invites included.
t('owner alone uses no seat', seatsUsed(1, 0) === 0);
t('owner + 1 member + 2 invites = 3 seats', seatsUsed(2, 2) === 3);
t('read-only: no new teammates, 1 producer seat; the trial 2 teammates', PLANS.free.members === 0 && PLANS.free.producers === 1 && PLANS.trial.members === 2);
t('every plan that can be used has a seat limit', Object.values(PLANS).every((p) => Number.isInteger(p.members) && (p.readOnly || p.members >= 1)));
t('seats grow with the plan', PLANS.free.members <= PLANS.creator.members && PLANS.creator.members <= PLANS.pro.members && PLANS.pro.members <= PLANS.business.members);
const first = seatVerdict({ used: 0, limit: 1, enforced: true }, 'Free');
t('free: the first teammate fits, and fills the plan', first.ok && first.full);
const second = seatVerdict({ used: 1, limit: 1, enforced: true }, 'Free');
t('free: a second teammate is refused with 402 and the plan named', !second.ok && second.status === 402 && second.message.includes('Free plan includes 1 teammate'));
const soft = seatVerdict({ used: 1, limit: 1, enforced: false }, 'Free');
t('limits not enforced: allowed, but marked full for the note', soft.ok && soft.full);
const roomy = seatVerdict({ used: 1, limit: 5, enforced: true }, 'Pro');
t('below the limit: allowed and not full', roomy.ok && !roomy.full);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
