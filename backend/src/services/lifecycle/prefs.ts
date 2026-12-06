import mongoose from 'mongoose';
import User from '../../models/User';
import { isLifecycleTopic, LIFECYCLE_TOPICS, type LifecycleTopic } from './lifecycleRules';

/**
 * Settings > Notifications "Emails from Cue": which lifecycle topics (tips,
 * weekly digest, usage alerts) are on. Stored as the ones turned off
 * (User.notificationPrefs.lifecycleOff), so every topic is on until the
 * person turns it off here or with the one-click unsubscribe in the email.
 */

export async function lifecycleTopics(userId: string): Promise<LifecycleTopic[]> {
  const u = await User.findById(userId).select('notificationPrefs.lifecycleOff').lean<{ notificationPrefs?: { lifecycleOff?: string[] } }>();
  const off = u?.notificationPrefs?.lifecycleOff ?? [];
  return LIFECYCLE_TOPICS.filter((t) => !off.includes(t));
}

/** Saves the topics that stay on; null when the body is not a list. */
export async function setLifecycleTopics(userId: string, on: unknown): Promise<LifecycleTopic[] | null> {
  if (!Array.isArray(on)) return null;
  const keep = new Set(on.filter(isLifecycleTopic));
  const off = LIFECYCLE_TOPICS.filter((t) => !keep.has(t));
  await User.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: { 'notificationPrefs.lifecycleOff': off } });
  return LIFECYCLE_TOPICS.filter((t) => keep.has(t));
}
