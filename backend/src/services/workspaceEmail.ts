import { esc } from './inviteEmail';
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

export function workspaceInviteEmail(o: { inviter: string; workspace: string; role: WorkspaceRole; link: string; email: string }) {
  const subject = `${o.inviter} invited you to ${o.workspace} on Cue`;
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 8px"><b style="font-size:20px">Cue</b></td></tr>
<tr><td style="padding:8px 28px 0">
<p style="margin:0;font-size:14px;color:#4A4E55">${esc(o.inviter)} invited you to join</p>
<h1 style="margin:6px 0 0;font-size:28px;line-height:1.2;font-weight:600">${esc(o.workspace)}</h1>
<p style="margin:10px 0 0;font-size:15px;color:#4A4E55">${ROLE_LINE[o.role]}</p>
</td></tr>
<tr><td style="padding:24px 28px 8px"><a href="${esc(o.link)}" style="display:inline-block;background:#C7F000;color:#000;text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000">Join the workspace</a></td></tr>
<tr><td style="padding:8px 28px 28px;font-size:13px;color:#4A4E55">Sign in with ${esc(o.email)} to join. The link works for 7 days. Or open: <a href="${esc(o.link)}" style="color:#000">${esc(o.link)}</a></td></tr>
</table>
<p style="font-size:12px;color:#6B6F76;margin:16px 0 0">Sent by Cue for ${esc(o.inviter)}. If you weren't expecting this, you can ignore it.</p>
</td></tr></table></body></html>`;
  const text = `${o.inviter} invited you to join ${o.workspace} on Cue.\n${ROLE_LINE[o.role]}\n\nJoin: ${o.link}\n\nSign in with ${o.email} to join. The link works for 7 days.`;
  return { subject, html, text };
}
