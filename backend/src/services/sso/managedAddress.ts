import mongoose from 'mongoose';
import { ScimUser } from '../../models/Scim';
import { SsoConnection, SsoDomain } from '../../models/Sso';
import { Workspace } from '../../models/Workspace';
import { emailDomain } from '../../utils/ssoRules';

/**
 * A managed address (security review 2026-12-17): the account's email is on a
 * domain a workspace verified, and that workspace's identity provider manages
 * the person, because it provisioned them over SCIM (any row: active,
 * deactivated or deleted, the rows `scimBlocksSignIn` reads) or because the
 * domain requires SSO with SSO on. SCIM, the SCIM sign-in block and Require
 * SSO all find the person by the domain of their current address, so such an
 * account must not move its own email out of that domain (Okta's and
 * Google Workspace's managed users: the address changes at the IdP). The owner
 * of that workspace is exempt (break-glass, as with Require SSO and SCIM).
 */

type Id = mongoose.Types.ObjectId;

export const MANAGED_ADDRESS_MESSAGE = 'Your organization manages this email address; change it in your identity provider.';

export async function addressIsManaged(user: { _id: unknown; email?: string }): Promise<boolean> {
  const domain = emailDomain(user.email);
  if (!domain) return false;
  const row = await SsoDomain.findOne({ domain, verifiedAt: { $type: 'date' } }).select('workspaceId requireSso').lean<{ workspaceId: Id; requireSso: boolean }>();
  if (!row) return false;
  const ws = await Workspace.findById(row.workspaceId).select('ownerId').lean<{ ownerId: Id }>();
  if (!ws || String(ws.ownerId) === String(user._id)) return false;
  if (await ScimUser.exists({ workspaceId: row.workspaceId, userId: user._id })) return true;
  return row.requireSso && Boolean(await SsoConnection.exists({ workspaceId: row.workspaceId, enabled: true }));
}
