import mongoose from 'mongoose';
import { ApiIdempotency, ApiKey } from '../../models/ApiKey';
import { WebhookDelivery, WebhookEndpoint } from '../../models/Webhook';
import { logger } from '../../utils/logger';

/**
 * Where API keys and webhooks go when people or workspaces do
 * (docs/legal/DATA_RETENTION.md): a removed workspace takes all of them; a
 * deleted account takes the keys and endpoints it made (they acted for it);
 * a member who leaves or is removed has their keys revoked at once and their
 * endpoints turned off (the remaining admins decide), so workspace data never
 * keeps flowing to someone no longer in it.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string | Id): Id => new mongoose.Types.ObjectId(String(v));

export async function deleteDeveloperOfWorkspaces(wsIds: Id[]): Promise<void> {
  if (!wsIds.length) return;
  const w = { workspaceId: { $in: wsIds } };
  await Promise.all([ApiKey.deleteMany(w), ApiIdempotency.deleteMany(w), WebhookEndpoint.deleteMany(w), WebhookDelivery.deleteMany(w)]);
}

export async function forgetDeveloperOf(userId: string | Id): Promise<void> {
  const uid = oid(userId);
  const keyIds = await ApiKey.find({ createdBy: uid }).distinct('_id');
  const endpointIds = await WebhookEndpoint.find({ createdBy: uid }).distinct('_id');
  await Promise.all([
    ApiKey.deleteMany({ createdBy: uid }), ApiIdempotency.deleteMany({ keyId: { $in: [...keyIds, uid] } }),
    WebhookEndpoint.deleteMany({ createdBy: uid }), WebhookDelivery.deleteMany({ endpointId: { $in: endpointIds } }),
  ]);
}

export async function dropMemberDeveloper(wsId: string | Id, userId: string | Id, now = Date.now()): Promise<void> {
  const mine = { workspaceId: oid(wsId), createdBy: oid(userId) };
  try {
    await ApiKey.updateMany({ ...mine, revokedAt: null }, { $set: { revokedAt: new Date(now), purgeAt: new Date(now + 90 * 86_400_000) } });
    await WebhookEndpoint.updateMany({ ...mine, enabled: true }, { $set: { enabled: false, disabledReason: 'Turned off because the person who added it left the workspace. Check the address, then turn it back on.' } });
  } catch (error) {
    logger.error('Revoking a leaving member\'s API keys failed', error as Error);
    throw error;
  }
}
