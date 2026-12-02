import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AvatarUsage } from '../../models/AvatarUsage';
import { AvatarVideo } from '../../models/AvatarVideo';
import { logger } from '../../utils/logger';
import { planRefusal } from '../../utils/avatarRules';
import { planFor } from '../usage';

/**
 * The avatar minutes meter (models/AvatarUsage.ts). Always tracked; refused
 * only when USAGE_ENFORCE is on, like every other limit.
 *
 *   reserve: one conditional $inc that applies only while reserved + used +
 *            need stays within the plan, so ten requests at once can never
 *            pass a check that only one of them fits;
 *   settle:  once per video (a claim on AvatarVideo.settled): the reservation
 *            is given back and the real length counted, even when it runs
 *            past what was reserved (that is logged, never left uncounted).
 */

export const usageMonth = (d = new Date()): string => d.toISOString().slice(0, 7);
const round1 = (n: number): number => Math.round(n * 10) / 10;

export interface Meter { used: number; reserved: number }

export async function meterOf(userId: string, month = usageMonth()): Promise<Meter> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return { used: 0, reserved: 0 };
  const row = await AvatarUsage.findOne({ userId, month }).select('used reserved').lean<Meter>();
  return { used: round1(row?.used ?? 0), reserved: round1(row?.reserved ?? 0) };
}

export type Reservation = { ok: true; month: string } | { ok: false; message: string };

/** Holds `need` minutes for a video, or says why the plan refuses them. */
export async function reserveMinutes(userId: string, need: number): Promise<Reservation> {
  const month = usageMonth();
  const uid = new mongoose.Types.ObjectId(userId);
  await AvatarUsage.updateOne({ userId: uid, month }, { $setOnInsert: { reserved: 0, used: 0 } }, { upsert: true }).catch((e: { code?: number }) => {
    if (e.code !== 11000) throw e;
  });
  if (!env.USAGE_ENFORCE) {
    await AvatarUsage.updateOne({ userId: uid, month }, { $inc: { reserved: need } });
    return { ok: true, month };
  }
  const plan = await planFor(userId);
  const taken = plan.avatarMinutes > 0 ? await AvatarUsage.findOneAndUpdate(
    { userId: uid, month, $expr: { $lte: [{ $add: ['$reserved', '$used', need] }, plan.avatarMinutes + 1e-9] } },
    { $inc: { reserved: need } }, { new: true },
  ) : null;
  if (taken) return { ok: true, month };
  const m = await meterOf(userId, month);
  return { ok: false, message: planRefusal(plan, m.used + m.reserved, need) ?? `This needs more avatar minutes than the ${plan.name} plan has left this month.` };
}

/** Gives a reservation back before any video row holds it (the row could not be made). */
export async function releaseMinutes(userId: string, month: string, minutes: number): Promise<void> {
  await AvatarUsage.updateOne({ userId: new mongoose.Types.ObjectId(userId), month }, { $inc: { reserved: -minutes } });
}

/**
 * Settles a video's minutes exactly once: `realMinutes` 0 for a failed one.
 * The claim is on the video row, so a retried or concurrent turn cannot
 * settle it twice.
 */
export async function settleVideo(videoId: unknown, realMinutes: number): Promise<void> {
  const row = await AvatarVideo.findOneAndUpdate({ _id: videoId, settled: { $ne: true } }, { $set: { settled: true } }, { new: false })
    .select('userId usageMonth reservedMinutes').lean<{ userId: mongoose.Types.ObjectId; usageMonth?: string; reservedMinutes?: number }>();
  if (!row?.usageMonth) return;
  const reserved = row.reservedMinutes ?? 0;
  await AvatarUsage.updateOne({ userId: row.userId, month: row.usageMonth }, { $inc: { reserved: -reserved, used: realMinutes } });
  if (realMinutes > reserved * 1.25 + 0.2) {
    logger.warn('Avatar video ran longer than its reservation; billed at its real length', { videoId: String(videoId), reserved, realMinutes });
  }
}
