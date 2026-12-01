import mongoose from 'mongoose';
import { AlertSourceConnection } from '../../../models/AlertSourceConnection';

/**
 * Twitch alerts sit on the shared token store: the person's alert row for
 * Twitch only points at their connected Twitch account (SocialAccount, the
 * one going live uses) through `socialAccountId`; no token of its own. Kept
 * free of the social services so accounts.ts can call it without a cycle.
 */

type Id = mongoose.Types.ObjectId;

/** After a Twitch connect that asked for 'alerts': the person's Twitch alert row points at that account. */
export async function linkTwitchAlerts(userId: Id, acc: { _id: Id; externalId: string; name: string; scopes: string[] }): Promise<void> {
  await AlertSourceConnection.findOneAndUpdate(
    { userId, platform: 'twitch' },
    {
      $set: { socialAccountId: acc._id, externalId: acc.externalId, name: acc.name, scopes: acc.scopes, status: 'connected', enabled: true, connectedAt: new Date() },
      $unset: { lastError: 1, accessSealed: 1, refreshSealed: 1, expiresAt: 1 },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/** A Twitch account left Connected accounts: alert rows that used it go too (they have nothing to listen with). */
export async function unlinkAlertsOfAccount(accountId: Id): Promise<void> {
  await AlertSourceConnection.deleteMany({ socialAccountId: accountId, platform: 'twitch' });
}
