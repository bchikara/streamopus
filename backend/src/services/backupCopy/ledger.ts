import Session from '../../models/Session';
import { env } from '../../config/env';
import { egressClient } from '../livekitServer';
import type { BackupDeps, BackupEgressClient, BackupEntry, BackupLedger } from './egress';

/**
 * Production wiring for egress.ts: the running backups live on the Session
 * (`Session.backupCopies`) next to the finished-show recording, and the
 * egress writes to R2 with the same S3 settings as services/programRecording.ts.
 */

type Row = Omit<BackupEntry, 'startedAt'> & { startedAt: Date };

const toEntry = (r: Row): BackupEntry => ({ ...r, startedAt: new Date(r.startedAt).getTime() });
const toRow = (e: Partial<BackupEntry>): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...e };
  if (e.startedAt !== undefined) out.startedAt = new Date(e.startedAt);
  return out;
};

export const sessionLedger: BackupLedger = {
  async entries(sessionId) {
    const s = await Session.findById(sessionId).select('backupCopies').lean<{ backupCopies?: Row[] }>();
    return (s?.backupCopies ?? []).map(toEntry);
  },
  async claim(sessionId, entry) {
    const res = await Session.updateOne(
      { _id: sessionId, backupCopies: { $not: { $elemMatch: { userId: entry.userId, takeId: entry.takeId, state: { $in: ['starting', 'running'] } } } } },
      { $push: { backupCopies: toRow(entry) } },
    );
    return res.modifiedCount === 1;
  },
  async update(sessionId, id, patch) {
    const set = Object.fromEntries(Object.entries(toRow(patch)).map(([k, v]) => [`backupCopies.$.${k}`, v]));
    await Session.updateOne({ _id: sessionId, 'backupCopies.id': id }, { $set: set });
  },
  async drop(sessionId, id) {
    await Session.updateOne({ _id: sessionId }, { $pull: { backupCopies: { id } } });
  },
  async takeAll(sessionId) {
    const prior = await Session.findOneAndUpdate(
      { _id: sessionId, 'backupCopies.0': { $exists: true } },
      { $unset: { backupCopies: 1 } },
      { new: false, projection: { backupCopies: 1 } },
    ).lean<{ backupCopies?: Row[] }>();
    return (prior?.backupCopies ?? []).map(toEntry);
  },
};

async function r2Output(key: string): Promise<{ output: unknown; opts: unknown }> {
  const { EncodedFileOutput, EncodedFileType, S3Upload, EncodingOptionsPreset } = await import('livekit-server-sdk');
  const file = new EncodedFileOutput({
    fileType: EncodedFileType.MP4,
    filepath: key,
    output: {
      case: 's3',
      value: new S3Upload({
        accessKey: env.R2_ACCESS_KEY_ID,
        secret: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_BUCKET_NAME,
        endpoint: env.R2_ENDPOINT,
        region: 'auto',
        forcePathStyle: true,
      }),
    },
  });
  // 720p: a safety copy, lighter than the person's own recording, which stays the one used.
  return { output: { file }, opts: { screenShare: false, encodingOptions: EncodingOptionsPreset.H264_720P_30 } };
}

export const liveBackupDeps: BackupDeps = {
  client: async () => (await egressClient()) as unknown as BackupEgressClient,
  ledger: sessionLedger,
  output: r2Output,
  now: () => Date.now(),
};
