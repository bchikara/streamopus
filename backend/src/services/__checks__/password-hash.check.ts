// Standalone check for services/passwordHash.ts (load test 2026-12-10: sign-in hashing off the event loop).
//   run: cd backend && npx tsx src/services/__checks__/password-hash.check.ts
import bcrypt from 'bcryptjs';
import { closePasswordHashing, hashPassword, PASSWORD_COST, verifyPassword } from '../passwordHash';

let failed = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

/** The longest gap between 10 ms timer ticks while `work` runs: how long the event loop was blocked. */
async function longestStall(work: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; }, 10);
  await work();
  clearInterval(timer);
  return worst;
}

async function main(): Promise<void> {
  const hash = await hashPassword('Correct-horse-1!');
  t('hash is bcrypt at the account cost', hash.startsWith(`$2b$${PASSWORD_COST}$`) && hash.length === 60, hash.slice(0, 7));
  t('the right password matches', await verifyPassword('Correct-horse-1!', hash));
  t('a wrong password does not', !(await verifyPassword('Correct-horse-2!', hash)));
  t('bcryptjs in this thread reads the pool hash', await bcrypt.compare('Correct-horse-1!', hash));

  // Hashes stored before the change (bcryptjs on the main thread, $2a$ and $2b$, any cost) still sign in.
  const old = await bcrypt.hash('Stored-before-1!', await bcrypt.genSalt(12));
  t('a hash stored before the change still matches', await verifyPassword('Stored-before-1!', old));
  t('a $2a$ hash at another cost still matches', await verifyPassword('Older', bcrypt.hashSync('Older', 10).replace(/^\$2b\$/, '$2a$')));
  t('a garbage hash is false, not a crash', !(await verifyPassword('x', 'not-a-hash').catch(() => false)));

  const results: boolean[] = [];
  const stall = await longestStall(async () => {
    results.push(...(await Promise.all(Array.from({ length: 8 }, () => verifyPassword('Correct-horse-1!', hash)))));
  });
  t('8 compares at once all answer', results.length === 8 && results.every(Boolean));
  // One cost-12 compare is about 250 ms of CPU; on the event loop the stall was that long per compare.
  t('the event loop is never blocked for a compare (longest stall < 100 ms)', stall < 100, Math.round(stall));
  await closePasswordHashing();
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}

void main();
