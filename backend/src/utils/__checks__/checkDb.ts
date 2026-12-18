/**
 * One database per check run. Checks that write rows and then run a step that
 * reads every row of a kind (a recovery after a "restart", a results sweep, a
 * retention purge, a backfill, a `deleteMany({})`) cannot share a database
 * with another run: one run's step takes or deletes the other run's rows.
 * social-schedule-db flaked exactly this way (its recovery queued the other
 * run's posts). Every 'db' check in scripts/run-checks.mjs connects through
 * here instead, so parallel runs, worktrees and CI never meet.
 *
 * The server is CHECK_MONGO_URI's (any database named in it is replaced);
 * unset is refused, never localhost:27017. The database is opus-check-<name>-<pid>,
 * dropped at the end after Mongoose's index builds finish (dropping during a
 * build lets the build bring the database back). A run that crashed before
 * its drop is swept by the next run on the same machine once its pid is gone.
 *
 * Imports nothing from the app, so a check may call checkDbUri() to set
 * MONGODB_URI before it loads app modules.
 */
import mongoose from 'mongoose';

const PREFIX = 'opus-check-';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** This run's database for a check called `name` (letters, digits and dashes). */
export function checkDbUri(name: string): string {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`check database name "${name}" must be lowercase letters, digits and dashes`);
  // Never a default: localhost:27017 is the owner's dev Mongo. Refused unless this run names its server.
  if (!process.env.CHECK_MONGO_URI) throw new Error('CHECK_MONGO_URI is not set. A db check never falls back to mongodb://localhost:27017 (the shared dev server). Set CHECK_MONGO_URI=mongodb://localhost:<your mongod port>.');
  const url = new URL(process.env.CHECK_MONGO_URI);
  url.pathname = `/${PREFIX}${name}-${process.pid}`;
  return url.toString();
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Drops check databases left by runs on this machine that died before their own drop. */
async function sweepOrphans(uri: string): Promise<void> {
  if (!LOCAL_HOSTS.has(new URL(uri).hostname)) return;
  const admin = mongoose.connection.db?.admin();
  if (!admin) return;
  const { databases } = await admin.listDatabases({ nameOnly: true });
  for (const { name } of databases) {
    const pid = Number(/^opus-check-[a-z0-9-]+-(\d+)$/.exec(name)?.[1]);
    if (!pid || pid === process.pid || pidAlive(pid)) continue;
    await mongoose.connection.useDb(name, { useCache: false }).dropDatabase();
  }
}

/** Waits for a model's index build; anything that is not a model (an embedded document's class) has none. */
async function indexesBuilt(model: unknown): Promise<void> {
  const init = (model as { init?: unknown } | null)?.init;
  if (typeof init === 'function') await (init as () => Promise<unknown>).call(model).catch(() => undefined);
}

let writesWait = false;
/**
 * A fresh database has no indexes until Mongoose builds them, in the
 * background, after each model is compiled. Checks that prove a unique index
 * holds (a re-sent batch written once, two sends at once) would race that
 * build, so every model compiled from here on finishes its index build before
 * its first write.
 */
function writesWaitForIndexes(): void {
  if (writesWait) return;
  writesWait = true;
  mongoose.plugin((schema) => {
    schema.pre('save', async function (this: mongoose.Document) { await indexesBuilt(this.constructor); });
    schema.pre('insertMany', async function (this: mongoose.Model<unknown>) { await indexesBuilt(this); });
    schema.pre('bulkWrite', async function (this: mongoose.Model<unknown>) { await indexesBuilt(this); });
    schema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne'], async function (this: mongoose.Query<unknown, unknown>) {
      await indexesBuilt(this.model);
    });
  });
}

/** Connects Mongoose to this run's own database (indexes built before use) and returns its URI. */
export async function openCheckDb(name: string): Promise<string> {
  const uri = checkDbUri(name);
  writesWaitForIndexes();
  await mongoose.connect(uri);
  await Promise.all(Object.values(mongoose.connection.models).map(indexesBuilt));
  await sweepOrphans(uri).catch(() => undefined);
  return uri;
}

/** Waits for index builds, drops this run's database (never any other) and disconnects. */
export async function closeCheckDb(): Promise<void> {
  const conn = mongoose.connection;
  if (conn.readyState === mongoose.ConnectionStates.connected && conn.name.startsWith(PREFIX)) {
    await Promise.all(Object.values(conn.models).map((m) => m.init().catch(() => undefined)));
    await conn.dropDatabase().catch((error: unknown) => {
      process.stdout.write(`note: could not drop ${conn.name}: ${(error as Error).message}\n`);
    });
  }
  await mongoose.disconnect().catch(() => undefined);
}
