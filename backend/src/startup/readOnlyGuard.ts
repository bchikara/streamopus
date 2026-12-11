import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose, { type Schema } from 'mongoose';

/**
 * The server half of "view as user" being read only (middleware/viewAsGuard.ts
 * is the HTTP half). A request made with a view-as sign-in runs inside
 * `readOnly.run(...)`; inside it nothing may change the person's data or act
 * for them, even from a GET handler with a side effect:
 *   - every Mongoose write (save, create, insertMany, any update, replace or
 *     delete, bulkWrite) through the plugin below, and every native driver
 *     write (collection.insert/update/replace/delete/bulkWrite/findOneAnd*)
 *     through startup/readOnlyPatches.ts;
 *   - queue adds, storage puts/deletes, outbound HTTP (Stripe, platform
 *     adapters, connectors, AI providers) and socket emits (readOnlyPatches.ts);
 *   - email sends (emailService.sendEmail) and Stripe calls (stripeApi.ts,
 *     stripeConnect.ts) call `assertWritable` themselves as well.
 * A refusal throws ReadOnlyError; the guard answers 403 view-as-read-only.
 * Handlers with a lazy side effect (a repair, a "last seen" stamp) skip it
 * when `viewingAs()` is set, so the read itself still works.
 * Loaded by server.ts before any model is compiled: a global plugin only
 * reaches models made after it.
 */

export interface ReadOnlyStore { viewAs: string; refused: string[] }

export const readOnly = new AsyncLocalStorage<ReadOnlyStore>();

export class ReadOnlyError extends Error {
  readonly statusCode = 403;
  readonly code = 'view-as-read-only';
  constructor(readonly what = 'database write') { super(`Not available while viewing as this person (${what})`); this.name = 'ReadOnlyError'; }
}

/** The staff id when this code runs inside a view-as request, else null. */
export function viewingAs(): string | null {
  return readOnly.getStore()?.viewAs ?? null;
}

/** Throws ReadOnlyError inside a view-as request (and remembers what was refused), else does nothing. */
export function assertWritable(what: string): void {
  const store = readOnly.getStore();
  if (!store) return;
  if (store.refused.length < 20) store.refused.push(what);
  throw new ReadOnlyError(what);
}

/** Runs `fn` as a view-as request would (checks and the guard). */
export function runReadOnly<T>(viewAs: string, fn: () => T): T {
  return readOnly.run({ viewAs, refused: [] }, fn);
}

function refuse(next: (err?: Error) => void): void {
  try { assertWritable('database write'); next(); } catch (e) { next(e as Error); }
}

const QUERY_WRITES = ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'replaceOne', 'deleteOne', 'deleteMany'] as const;

export function readOnlyPlugin(schema: Schema): void {
  schema.pre('save', function (next) { refuse(next); });
  for (const op of QUERY_WRITES) schema.pre(op, { query: true, document: false }, function (next) { refuse(next); });
  schema.pre('deleteOne', { document: true, query: false }, function (next) { refuse(next); });
  schema.pre('insertMany', function (next) { refuse(next); });
  schema.pre('bulkWrite', function (next) { refuse(next); });
}

mongoose.plugin(readOnlyPlugin);
