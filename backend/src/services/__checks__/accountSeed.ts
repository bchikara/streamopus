/**
 * Shared set-up for the data-deletion and account-export checks: an R2 stub
 * that records the keys Cue asked to delete (no network), a fake studio store
 * (no Redis), and a raw-row writer that remembers every row it made so the
 * check can remove leftovers whatever happens. Rows are written straight to
 * the collection (no validation): the checks are about which rows exist, not
 * their shape. Only ever used against the throwaway opus-e2e database.
 */
import mongoose from 'mongoose';
import { S3Client } from '@aws-sdk/client-s3';

/** CHECK_MONGO_URI points the checks at a throwaway mongod (as meeting-live-unique-db does). */
export const E2E_DB = process.env.CHECK_MONGO_URI || 'mongodb://localhost:27017/opus-e2e';

export interface R2Stub { deleted: Set<string>; sent: number }

/** Every S3 call answers at once; DeleteObject keys are recorded. */
export function stubR2(): R2Stub {
  const stub: R2Stub = { deleted: new Set(), sent: 0 };
  const proto = S3Client.prototype as unknown as { send: (cmd: { input?: { Key?: string } }) => Promise<unknown> };
  proto.send = async (cmd) => {
    stub.sent++;
    if (cmd.constructor.name === 'DeleteObjectCommand' && cmd.input?.Key) stub.deleted.add(cmd.input.Key);
    return {};
  };
  return stub;
}

export const id = (): mongoose.Types.ObjectId => new mongoose.Types.ObjectId();

/** Anything with a collection: every model. */
export interface Coll { collection: mongoose.Collection }

export class Seeder {
  private made: Array<{ model: Coll; _id: mongoose.Types.ObjectId }> = [];

  async put(model: Coll, doc: Record<string, unknown>): Promise<mongoose.Types.ObjectId> {
    const _id = (doc._id as mongoose.Types.ObjectId | undefined) ?? id();
    await model.collection.insertOne({ createdAt: new Date(), updatedAt: new Date(), ...doc, _id });
    this.made.push({ model, _id });
    return _id;
  }

  /** Removes whatever the check left behind. */
  async cleanUp(): Promise<void> {
    for (const { model, _id } of this.made) await model.collection.deleteOne({ _id }).catch(() => undefined);
  }
}

let failed = 0;
let passed = 0;

export function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

export function finish(): void {
  process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
  // Imported services may hold connections open (Redis, queues); end like the other db checks.
  process.exit(failed ? 1 : 0);
}
