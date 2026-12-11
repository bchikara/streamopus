import mongoose from 'mongoose';
import Queue from 'bull';
import { S3Client } from '@aws-sdk/client-s3';
import { Server } from 'socket.io';
import { assertWritable, readOnly } from './readOnlyGuard';

/**
 * Defense in depth for "view as user" (startup/readOnlyGuard.ts): the shared
 * helpers every side effect goes through refuse inside a view-as request,
 * whatever handler started them. Patched once, on the prototypes, so a new
 * caller is covered without remembering to ask:
 *   - native MongoDB collection writes (the driver Mongoose also uses);
 *   - Bull queue adds and job changes;
 *   - S3/R2 writes (put, copy, delete, multipart) on every S3Client;
 *   - outbound fetch (Stripe, the platform adapters, connectors, CRMs, AI);
 *   - socket.io broadcasts (io.emit, io.to(room).emit).
 * Outside a view-as request each wrapper only reads the store and calls through.
 */

type Fn = (this: unknown, ...args: unknown[]) => unknown;
type Proto = Record<string, unknown>;

/** Wraps proto[name] so it refuses inside a view-as request; async ones reject, sync ones throw. */
function guard(proto: Proto, names: readonly string[], what: string, async: boolean): void {
  for (const name of names) {
    const original = proto[name];
    if (typeof original !== 'function' || (original as { readOnlyGuarded?: boolean }).readOnlyGuarded) continue;
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      if (readOnly.getStore()) {
        if (!async) assertWritable(`${what} ${name}`);
        else try { assertWritable(`${what} ${name}`); } catch (e) { return Promise.reject(e); }
      }
      return (original as Fn).apply(this, args);
    };
    Object.defineProperty(wrapped, 'readOnlyGuarded', { value: true });
    proto[name] = wrapped;
  }
}

export const COLLECTION_WRITES = [
  'insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
  'bulkWrite', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'drop', 'rename',
] as const;
export const QUEUE_WRITES = ['add', 'addBulk', 'removeJobs', 'empty', 'clean', 'obliterate', 'pause', 'resume', 'removeRepeatable', 'removeRepeatableByKey'] as const;
export const JOB_WRITES = ['update', 'remove', 'retry', 'discard', 'promote', 'moveToFailed', 'moveToCompleted', 'progress', 'log'] as const;

/** S3 commands that change storage (and so are refused); reads like GetObject and HeadObject pass. */
export function isStorageWrite(commandName: string): boolean {
  return /^(Put|Delete|Copy|Create|Upload|Complete|Abort|Restore)/.test(commandName);
}

function patchStorage(): void {
  const proto = S3Client.prototype as unknown as Proto;
  const original = proto.send as Fn & { readOnlyGuarded?: boolean };
  if (original.readOnlyGuarded) return;
  const send = function (this: unknown, ...args: unknown[]): unknown {
    const name = (args[0] as { constructor?: { name?: string } } | undefined)?.constructor?.name ?? '';
    if (readOnly.getStore() && isStorageWrite(name)) {
      try { assertWritable(`storage ${name}`); } catch (e) { return Promise.reject(e); }
    }
    return original.apply(this, args);
  };
  Object.defineProperty(send, 'readOnlyGuarded', { value: true });
  proto.send = send;
}

function patchFetch(): void {
  const original = globalThis.fetch as typeof fetch & { readOnlyGuarded?: boolean };
  if (typeof original !== 'function' || original.readOnlyGuarded) return;
  const wrapped = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    if (readOnly.getStore()) {
      try { assertWritable('outbound request'); } catch (e) { return Promise.reject(e); }
    }
    return original(input, init);
  };
  Object.defineProperty(wrapped, 'readOnlyGuarded', { value: true });
  globalThis.fetch = wrapped as typeof fetch;
}

/** socket.io's BroadcastOperator (io.emit and io.to(room).emit both end in its emit); the package does not export it, so read it off an unattached server. */
function broadcastProto(): Proto {
  // Never attached to an HTTP server, so it holds no engine, port or timer.
  return Object.getPrototypeOf(new Server().to('read-only-probe')) as Proto;
}

export function installReadOnlyPatches(): void {
  guard(mongoose.mongo.Collection.prototype as unknown as Proto, COLLECTION_WRITES, 'collection', true);
  guard((Queue as unknown as { prototype: Proto }).prototype, QUEUE_WRITES, 'queue', true);
  guard((Queue as unknown as { Job: { prototype: Proto } }).Job.prototype, JOB_WRITES, 'job', true);
  guard(broadcastProto(), ['emit'], 'socket', false);
  patchStorage();
  patchFetch();
}

installReadOnlyPatches();
