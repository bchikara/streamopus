import { renderEmail, type RenderedEmail } from './email/layout';
import type { WorkspaceRole } from '../utils/workspaceRoles';

/**
 * The email a teammate receives (Linear's and Figma's team invites: who
 * invited you, to which workspace, as what, one button, when it stops
 * working). The link is built by the server, never taken from the request.
 */

const ROLE_LINE: Record<WorkspaceRole, string> = {
  owner: 'You will own this workspace.',
  admin: 'As an admin you can make and change everything, and manage people.',
  editor: 'As an editor you can make and change shows, recordings, edits, setups and brand kits.',
  viewer: 'As a viewer you can watch everything and leave comments.',
};

export function workspaceInviteEmail(o: { inviter: string; workspace: string; role: WorkspaceRole; link: string; email: string }): RenderedEmail {
  return renderEmail(`${o.inviter} invited you to ${o.workspace} on Cue`, {
    preheader: `Join ${o.workspace} on Cue. The link works for 7 days.`,
    eyebrow: `${o.inviter} invited you to join`,
    heading: o.workspace,
    paragraphs: [ROLE_LINE[o.role], `Sign in with ${o.email} to join. The link works for 7 days.`],
    button: { label: 'Join the workspace', href: o.link },
    footer: { why: `Sent by Cue for ${o.inviter} because they invited this address to a workspace. If you were not expecting it, you can ignore it.` },
  });
}
