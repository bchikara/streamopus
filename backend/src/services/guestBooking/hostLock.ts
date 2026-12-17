import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { BookingLock } from '../../models/GuestBooking';

/**
 * One booking at a time per host: a short lease on the host's BookingLock
 * row. Taking it is one atomic upsert (an expired lease is taken over; a held
 * one makes the upsert collide on the unique hostId and fail), so two guests
 * booking at once are put in a line and the second sees the first's session.
 * The lease outlives any real booking by far; a crashed holder frees it when
 * it expires.
 */

const LEASE_MS = 20_000;
const TRIES = 60;
const PAUSE_MS = 50;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function take(hostId: mongoose.Types.ObjectId): Promise<string | null> {
  const holder = randomUUID();
  const now = new Date();
  try {
    const row = await BookingLock.findOneAndUpdate(
      { hostId, until: { $lt: now } },
      { $set: { until: new Date(now.getTime() + LEASE_MS), holder } },
      { upsert: true, new: true },
    ).lean<{ holder: string }>();
    return row?.holder === holder ? holder : null;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return null;
    throw error;
  }
}

export class HostBusyError extends Error {
  constructor() { super('Another booking is being made. Try again in a moment.'); }
}

/** Runs `fn` holding the host's lease; throws HostBusyError when it cannot be had in about 3 seconds. */
export async function withHostLock<T>(hostId: mongoose.Types.ObjectId, fn: () => Promise<T>): Promise<T> {
  let holder: string | null = null;
  for (let i = 0; i < TRIES && !holder; i++) {
    holder = await take(hostId);
    if (!holder) await pause(PAUSE_MS + Math.floor(Math.random() * PAUSE_MS));
  }
  if (!holder) throw new HostBusyError();
  try {
    return await fn();
  } finally {
    await BookingLock.updateOne({ hostId, holder }, { $set: { until: new Date(0) } }).catch(() => undefined);
  }
}
