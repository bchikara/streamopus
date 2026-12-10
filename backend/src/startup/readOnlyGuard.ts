import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose, { type Schema } from 'mongoose';

/**
 * The database half of "view as user" being read only (middleware/viewAsGuard.ts
 * is the HTTP half). A request made with a view-as sign-in runs inside
 * `readOnly.run(...)`; every Mongoose write started inside it (save, create,
 * insertMany, any update, replace or delete, bulkWrite) throws before it
 * reaches Mongo, so even a GET handler that writes as a side effect cannot
 * change the person's data while staff look. Loaded by server.ts before any
 * model is compiled: a global plugin only reaches models made after it.
 */

export const readOnly = new AsyncLocalStorage<{ viewAs: string }>();

export class ReadOnlyError extends Error {
  readonly statusCode = 403;
  constructor() { super('View as is read only'); this.name = 'ReadOnlyError'; }
}

function refuse(next: (err?: Error) => void): void {
  next(readOnly.getStore() ? new ReadOnlyError() : undefined);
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
