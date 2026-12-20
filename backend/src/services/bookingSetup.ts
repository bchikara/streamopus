import mongoose from 'mongoose';
import Setup from '../models/Setup';

/**
 * Where a booked show streams (tracker ux-bulk-quick-wins): the booking may
 * name one of the host's own setups, stored as the session's setup
 * (`Session.live.setupId`, the one the studio already shows and the Go live
 * dialog already picks first: services/stageState.ts liveSetup, frontend
 * HostDialogs preferSetupId). Only the booker's own setups, as liveSetup
 * reads them; a meeting never gets one.
 *
 * `raw`: undefined = leave as is; '' or null = no setup; an id = that setup.
 */
export type BookedSetup = { ok: true; change: false } | { ok: true; change: true; id: mongoose.Types.ObjectId | null } | { ok: false; status: number; message: string };

export function readSetupChoice(raw: unknown): { kind: 'keep' } | { kind: 'clear' } | { kind: 'id'; id: string } | { kind: 'bad' } {
  if (raw === undefined) return { kind: 'keep' };
  if (raw === null || raw === '') return { kind: 'clear' };
  if (typeof raw === 'string' && mongoose.Types.ObjectId.isValid(raw) && /^[a-f0-9]{24}$/i.test(raw)) return { kind: 'id', id: raw };
  return { kind: 'bad' };
}

export async function bookedSetup(userId: string, raw: unknown, sessionKind?: string): Promise<BookedSetup> {
  const choice = readSetupChoice(raw);
  if (choice.kind === 'keep') return { ok: true, change: false };
  if (choice.kind === 'clear') return { ok: true, change: true, id: null };
  if (choice.kind === 'bad') return { ok: false, status: 400, message: 'Pick one of your setups.' };
  if (sessionKind === 'meeting') return { ok: false, status: 400, message: 'A meeting does not stream.' };
  const setup = await Setup.findOne({ _id: choice.id, userId }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  if (!setup) return { ok: false, status: 404, message: 'That setup was not found.' };
  return { ok: true, change: true, id: setup._id };
}
