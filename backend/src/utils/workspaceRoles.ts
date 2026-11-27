/**
 * Team workspaces, the rules only (no database): who may do what, who may
 * change whom, how many seats a plan has left, where an old document belongs
 * and when an invite link still works. services/workspaceAccess.ts and
 * services/workspaceMembers.ts apply them; the checks in __checks__ pin them.
 *
 * Roles follow Figma, Loom and Riverside teams: Owner (one, can hand it on),
 * Admin (people and plan settings), Editor (makes and changes everything),
 * Viewer (watches and comments; reviewers get this role).
 */
import { inviteMatchesAccount } from './authRules';

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';
export const WORKSPACE_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'editor', 'viewer'];
/** Roles an invite or a role change may give (ownership only moves by transfer). */
export const ASSIGNABLE_ROLES: readonly WorkspaceRole[] = ['admin', 'editor', 'viewer'];

/**
 * What a request wants to do. view: open and play; comment: leave a note;
 * edit: create, change or delete shows, takes, edits, exports, setups and brand
 * kits; members: invite, remove and change people; billing: see the plan and
 * seats; own: transfer ownership, rename or delete the workspace.
 */
export type WorkspaceAction = 'view' | 'comment' | 'edit' | 'members' | 'billing' | 'own';

const RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
const NEEDS: Record<WorkspaceAction, WorkspaceRole> = {
  view: 'viewer', comment: 'viewer', edit: 'editor', members: 'admin', billing: 'admin', own: 'owner',
};

export const isWorkspaceRole = (v: unknown): v is WorkspaceRole => typeof v === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(v);
export const isAssignableRole = (v: unknown): v is WorkspaceRole => typeof v === 'string' && (ASSIGNABLE_ROLES as readonly string[]).includes(v);

/** The permission matrix: may someone with `role` (null: not a member) do `action`? */
export function can(role: WorkspaceRole | null | undefined, action: WorkspaceAction): boolean {
  if (!role) return false;
  return RANK[role] >= RANK[NEEDS[action]];
}

export type MemberVerdict = { ok: true } | { ok: false; status: 403 | 400; message: string };

const refuse = (message: string, status: 403 | 400 = 403): MemberVerdict => ({ ok: false, status, message });

/**
 * May `actor` give `target` (null: someone not yet in, an invite) the role
 * `next` (null: remove them)? Admins manage editors and viewers; only the
 * owner adds, changes or removes admins; nobody changes the owner this way.
 */
export function canChangeMember(actor: WorkspaceRole | null, target: WorkspaceRole | null, next: WorkspaceRole | null): MemberVerdict {
  if (!can(actor, 'members')) return refuse('Only the owner and admins can manage people.');
  if (target === 'owner') return refuse('The owner cannot be changed or removed. Transfer ownership first.');
  if (next === 'owner') return refuse('Use Transfer ownership to make someone the owner.', 400);
  if (next !== null && !isAssignableRole(next)) return refuse('Pick Admin, Editor or Viewer.', 400);
  const touchesAdmin = target === 'admin' || next === 'admin';
  if (touchesAdmin && actor !== 'owner') return refuse('Only the owner can add, change or remove admins.');
  return { ok: true };
}

/** May a member leave on their own? Everyone but the owner (who transfers first). */
export function canLeave(role: WorkspaceRole | null, personal: boolean): MemberVerdict {
  if (!role) return refuse('You are not in this workspace.', 400);
  if (role === 'owner') return refuse(personal ? 'This is your own workspace; it cannot be left.' : 'Transfer ownership before you leave.', 400);
  return { ok: true };
}

/** May ownership move from `actor` to a member who is now `target`? Personal workspaces stay with their person. */
export function canTransfer(actor: WorkspaceRole | null, target: WorkspaceRole | null, personal: boolean): MemberVerdict {
  if (actor !== 'owner') return refuse('Only the owner can transfer ownership.');
  if (personal) return refuse('Your own workspace stays yours. Make a team workspace to hand one on.', 400);
  if (!target) return refuse('They need to be a member first.', 400);
  if (target === 'owner') return refuse('They already own it.', 400);
  return { ok: true };
}

// ---- Seats ---------------------------------------------------------------

export interface SeatState {
  /** Teammates besides the owner, plus invites still waiting. */
  used: number;
  /** Teammates the plan includes besides the owner. */
  limit: number;
  /** Whether the limit refuses (USAGE_ENFORCE), as for the other plan limits. */
  enforced: boolean;
}

export type SeatVerdict = { ok: true; full: boolean } | { ok: false; status: 402; message: string };

export const seatsUsed = (memberCount: number, pendingInvites: number): number => Math.max(0, memberCount - 1) + Math.max(0, pendingInvites);

/** One more seat: allowed below the limit, refused at it only when limits are enforced. `full` says the note should show. */
export function seatVerdict(s: SeatState, planName: string): SeatVerdict {
  const full = s.used >= s.limit;
  if (full && s.enforced) {
    const n = s.limit === 1 ? '1 teammate' : `${s.limit} teammates`;
    return { ok: false, status: 402, message: `The ${planName} plan includes ${n}. Upgrade to add more people.` };
  }
  return { ok: true, full: s.used + 1 >= s.limit };
}

// ---- Where a document belongs -------------------------------------------

/** What a show, setup or brand kit carries: who made it and, since workspaces, which workspace it is in. */
export interface OwnedDoc { userId?: unknown; workspaceId?: unknown }

export type DocHome = { kind: 'workspace'; id: string } | { kind: 'personal'; ownerId: string } | { kind: 'none' };

/**
 * A document made before workspaces has no workspaceId: it belongs to the
 * personal workspace of the person who made it. Nothing is migrated.
 */
export function docHome(doc: OwnedDoc | null | undefined): DocHome {
  if (!doc) return { kind: 'none' };
  if (doc.workspaceId) return { kind: 'workspace', id: String(doc.workspaceId) };
  if (doc.userId) return { kind: 'personal', ownerId: String(doc.userId) };
  return { kind: 'none' };
}

/** A workspace as the scope filter needs it. */
export interface ScopeWorkspace<Id> { _id: Id; ownerId: Id; personal: boolean }

/**
 * The Mongo filter for "documents in this workspace". A personal workspace
 * also holds its owner's documents from before workspaces (no workspaceId).
 */
export function scopeFilter<Id>(ws: ScopeWorkspace<Id>): Record<string, unknown> {
  if (!ws.personal) return { workspaceId: ws._id };
  return { $or: [{ workspaceId: ws._id }, { workspaceId: null, userId: ws.ownerId }] };
}

/** The same rule as scopeFilter, for one document already loaded. */
export function inScope<Id>(ws: ScopeWorkspace<Id>, doc: OwnedDoc): boolean {
  const home = docHome(doc);
  if (home.kind === 'workspace') return home.id === String(ws._id);
  return ws.personal && home.kind === 'personal' && home.ownerId === String(ws.ownerId);
}

// ---- Invite links -------------------------------------------------------

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InviteLike { email: string; expiresAt: Date; revokedAt?: Date | null; acceptedAt?: Date | null }
export type InviteState = 'pending' | 'accepted' | 'revoked' | 'expired';

export const normEmail = (v: string): string => v.trim().toLowerCase();
export const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export const inviteExpiry = (now: number): Date => new Date(now + INVITE_TTL_MS);

export function inviteState(i: InviteLike, now: number): InviteState {
  if (i.acceptedAt) return 'accepted';
  if (i.revokedAt) return 'revoked';
  if (i.expiresAt.getTime() <= now) return 'expired';
  return 'pending';
}

export type AcceptVerdict = { ok: true } | { ok: false; status: 403 | 410; reason: InviteState | 'wrong-email' | 'unverified'; message: string };

/** May the signed-in person with this email take the invite? The address must match and be verified. */
export function acceptVerdict(i: InviteLike, caller: { email: string; emailVerified: boolean }, now: number): AcceptVerdict {
  const state = inviteState(i, now);
  if (state === 'accepted') return { ok: false, status: 410, reason: state, message: 'This invite was already used.' };
  if (state === 'revoked') return { ok: false, status: 410, reason: state, message: 'This invite was withdrawn. Ask for a new one.' };
  if (state === 'expired') return { ok: false, status: 410, reason: state, message: 'This invite has expired. Invites last 7 days; ask for a new one.' };
  // The sign-in lookup: an account stored under the old Gmail-normalised form still matches.
  if (!inviteMatchesAccount(i.email, caller.email)) {
    return { ok: false, status: 403, reason: 'wrong-email', message: `This invite is for ${i.email}. Sign in with that address to join.` };
  }
  if (!caller.emailVerified) return { ok: false, status: 403, reason: 'unverified', message: 'Verify your email address first, then open the invite again.' };
  return { ok: true };
}
