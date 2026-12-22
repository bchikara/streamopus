import mongoose from 'mongoose';
import { WITH_TRASHED } from '../../models/trash';
import User from '../../models/User';
import { Project } from '../../models/Project';
import { logger } from '../../utils/logger';
import type { Activation, ActivationEvent } from './onboardingRules';

/**
 * Activation milestones (first take, first guest joined, first export, first
 * live), stored once on the account for a later product-analytics
 * integration. No third-party analytics: this only writes the date. Every
 * call is fire-and-forget and never fails the action that triggered it.
 */

const validId = (id: unknown): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);

/** Sets each milestone only when the account does not have it yet. */
export async function storeActivation(userId: string, events: Activation): Promise<void> {
  if (!validId(userId)) return;
  await Promise.all(Object.entries(events).map(([k, at]) => (at
    ? User.updateOne({ _id: userId, [`activation.${k}`]: { $exists: false } }, { $set: { [`activation.${k}`]: at } })
    : null)));
}

/** A milestone happened now for this account. */
export function noteActivation(userId: unknown, event: ActivationEvent, at: Date = new Date()): void {
  const id = userId == null ? '' : String(userId);
  if (!validId(id)) return;
  storeActivation(id, { [event]: at }).catch((err: unknown) => logger.warn('Could not store activation', { event, err: String(err) }));
}

/** A milestone happened in a show: credited to the show's owner. */
export function noteActivationForShow(projectId: unknown, event: ActivationEvent): void {
  const id = projectId == null ? '' : String(projectId);
  if (!validId(id)) return;
  Project.findById(id).setOptions(WITH_TRASHED).select('userId').lean<{ userId?: mongoose.Types.ObjectId }>()
    .then((p) => { if (p?.userId) noteActivation(String(p.userId), event); })
    .catch((err: unknown) => logger.warn('Could not find the show for an activation', { event, err: String(err) }));
}
