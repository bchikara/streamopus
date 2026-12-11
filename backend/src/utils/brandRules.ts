import { can, type WorkspaceRole } from './workspaceRoles';

/**
 * Who changes a brand kit (collab-brand-kit, Canva's Brand Kit roles): the
 * workspace's own kits (no `pack`) are changed by owners and admins and used
 * by everyone; a kit a show pack made for one setup is that setup's look, so
 * editors may change it. Pure; checked by __checks__/brand-kit.check.ts.
 */

/** May someone with this role change (save, delete, make default) this kit? */
export function canChangeKit(role: WorkspaceRole | null | undefined, kit: { pack?: string | null } | null): boolean {
  return kit?.pack ? can(role, 'edit') : can(role, 'members');
}

export const KIT_ADMIN_MESSAGE = 'Only the workspace owner and admins can change brand kits. You can use them.';
