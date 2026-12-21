import { api } from '@/lib/api';
import { getData } from '@/lib/net/loadError';
import type { MeetingPolicy, PolicyChange, PolicyPage } from '@/lib/meeting/policy';

/**
 * Team workspaces (backend controllers/workspaceController.ts). The server
 * keeps which workspace the app shows, so every page's lists follow the
 * switcher without sending anything extra.
 */

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';

export interface WorkspaceSummary { id: string; name: string; personal: boolean; role: WorkspaceRole; members: number; current: boolean }
export interface WorkspaceList { current: string; workspaces: WorkspaceSummary[] }
export interface Member { userId: string; name: string; email: string; role: WorkspaceRole; joinedAt: string }
export interface Invite { id: string; email: string; role: WorkspaceRole; expiresAt: string; invitedBy: string }
export interface Seats { used: number; limit: number; enforced: boolean; planName?: string; planId?: string }
export interface MemberPage {
  workspace: WorkspaceSummary;
  you: { userId: string; role: WorkspaceRole; canManage: boolean };
  members: Member[];
  invites: Invite[];
  seats: Seats;
  /** Team rules (owners and admins change them): exports download only once approved. */
  settings?: TeamRuleSet;
  /** Owners and admins: members who have not turned on two-step sign-in. */
  withoutTwoStep?: string[];
}
/** Team rules (backend services/teamRules.ts). */
export interface TeamRuleSet { requireApproval: boolean; requirePostApproval?: boolean; requireTwoStep?: boolean; askAfterSocial?: boolean }
export interface InvitePreview { workspace: string; inviter: string; email: string; role: WorkspaceRole; state: 'pending' | 'accepted' | 'revoked' | 'expired' }

export const ROLE_LABEL: Record<WorkspaceRole, string> = { owner: 'Owner', admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };
export const ROLE_HINT: Record<WorkspaceRole, string> = {
  owner: 'Everything, and can hand the workspace on.',
  admin: 'Everything, and manages people.',
  editor: 'Makes and changes shows, recordings, edits, setups and brand kits.',
  viewer: 'Watches and comments. Good for reviewers and clients.',
};

export type Sent<T> = { ok: true; body: T } | { ok: false; status: number; message: string; code?: string };

/** One change; the server's own words come back when it is refused. */
async function send<T>(method: 'post' | 'patch' | 'delete', path: string, data?: unknown): Promise<Sent<T>> {
  const r = method === 'delete' ? await api.delete<unknown>(path) : await api[method]<unknown>(path, data);
  const body = r as unknown as Record<string, unknown>;
  if (r.success === false) {
    return { ok: false, status: r.status ?? 0, message: r.message || 'That did not work. Try again.', ...(typeof body.code === 'string' ? { code: body.code } : {}) };
  }
  return { ok: true, body: body as T };
}

export const loadWorkspaces = (): Promise<WorkspaceList> =>
  getData('/api/workspaces', (b) => (Array.isArray(b.workspaces) && typeof b.current === 'string' ? { current: b.current, workspaces: b.workspaces as WorkspaceSummary[] } : undefined));

export const loadMembers = (id: string): Promise<MemberPage> =>
  getData(`/api/workspaces/${encodeURIComponent(id)}/members`, (b) => (Array.isArray(b.members) && b.you ? (b as unknown as MemberPage) : undefined));

export const loadInvite = (token: string): Promise<InvitePreview> =>
  getData(`/api/workspaces/invites/${encodeURIComponent(token)}`, (b) => (b.invite ? (b.invite as InvitePreview) : undefined));

const at = (id: string) => `/api/workspaces/${encodeURIComponent(id)}`;

export const switchWorkspace = (id: string) => send<unknown>('post', `${at(id)}/switch`);
export const createWorkspace = (name: string) => send<{ workspace: WorkspaceSummary }>('post', '/api/workspaces', { name });
export const renameWorkspace = (id: string, name: string) => send<{ name: string }>('patch', at(id), { name });
export const inviteMember = (id: string, email: string, role: WorkspaceRole) => send<{ invite: Invite; link: string; seatsFull: boolean }>('post', `${at(id)}/invites`, { email, role });
export const revokeInvite = (id: string, inviteId: string) => send<unknown>('delete', `${at(id)}/invites/${encodeURIComponent(inviteId)}`);
export const changeRole = (id: string, userId: string, role: WorkspaceRole) => send<unknown>('patch', `${at(id)}/members/${encodeURIComponent(userId)}`, { role });
export const removeMember = (id: string, userId: string) => send<unknown>('delete', `${at(id)}/members/${encodeURIComponent(userId)}`);
export const leaveWorkspace = (id: string) => send<unknown>('post', `${at(id)}/leave`);
export const setTeamRules = (id: string, rules: Partial<TeamRuleSet>) => send<{ settings: TeamRuleSet }>('patch', `${at(id)}/settings`, rules);
/** Meeting rules (backend services/meetingPolicyAdmin.ts): any member reads, owners and admins change; `purging` when a shorter retention started deleting. */
export const loadMeetingPolicy = (id: string): Promise<PolicyPage> =>
  getData(`${at(id)}/meeting-policy`, (b) => (b.policy && b.defaults ? (b as unknown as PolicyPage) : undefined));
export async function saveMeetingPolicy(id: string, patch: Partial<MeetingPolicy>): Promise<Sent<{ policy: MeetingPolicy; changes: PolicyChange[]; purging: boolean }>> {
  const r = await api.put<unknown>(`${at(id)}/meeting-policy`, patch);
  const body = r as unknown as Record<string, unknown>;
  if (r.success === false) return { ok: false, status: r.status ?? 0, message: r.message || 'That did not save. Try again.', ...(typeof body.code === 'string' ? { code: body.code } : {}) };
  return { ok: true, body: body as unknown as { policy: MeetingPolicy; changes: PolicyChange[]; purging: boolean } };
}
export const transferOwnership = (id: string, userId: string) => send<unknown>('post', `${at(id)}/transfer`, { userId });
export const acceptInvite = (token: string) => send<{ workspace: { workspaceId: string; name: string } }>('post', `/api/workspaces/invites/${encodeURIComponent(token)}/accept`);

/** Stream chat blocked words (backend services/streamChat/blockedWords.ts): members read, owners and admins change. */
export interface ChatWords { useDefaults: boolean; words: string[]; defaults: string[]; canChange: boolean }
export const loadChatWords = (id: string): Promise<ChatWords> =>
  getData(`${at(id)}/chat-words`, (b) => (Array.isArray(b.words) && Array.isArray(b.defaults) ? (b as unknown as ChatWords) : undefined));
export async function saveChatWords(id: string, patch: { useDefaults?: boolean; words?: string[] }): Promise<Sent<ChatWords>> {
  const r = await api.put<unknown>(`${at(id)}/chat-words`, patch);
  if (r.success === false) return { ok: false, status: r.status ?? 0, message: r.message || 'That did not save. Try again.' };
  return { ok: true, body: r as unknown as ChatWords };
}

/** After a switch every list on the page belongs to another workspace: start the page over. */
export function reloadInto(path?: string): void {
  if (typeof window === 'undefined') return;
  if (path) window.location.assign(path);
  else window.location.reload();
}
