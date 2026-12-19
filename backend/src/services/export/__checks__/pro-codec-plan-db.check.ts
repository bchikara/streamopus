/**
 * Who pays for an editing-codec export (rec-pro-codecs; ../proCodecLimits.ts), against a real Mongo.
 *
 *   run:   npx tsx src/services/export/__checks__/pro-codec-plan-db.check.ts
 *   needs: a local mongod (CHECK_MONGO_URI or :27017); its own database, dropped at the end.
 *
 * Asserts (security review 2026-12-11): the plan is the show's payer, never the caller's or the edit
 * author's. A Pro member's show in a Free owner's workspace is refused; a Free member's show in a Pro
 * owner's workspace is allowed; a personal show (no workspace) follows its maker; a show that cannot be
 * found, or a workspace without an owner, counts as Free.
 */
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';

process.env.MONGODB_URI = checkDbUri('pro-codec-plan');

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

async function main(): Promise<void> {
  await openCheckDb('pro-codec-plan');
  const mongoose = (await import('mongoose')).default;
  const { payerOf, proCodecGateFor, showPayerId } = await import('../proCodecLimits');
  const { planFor } = await import('../../usage');
  const db = mongoose.connection.db;
  if (!db) throw new Error('no database');
  const id = () => new mongoose.Types.ObjectId();
  const now = new Date();
  // 'free' with an ended trial is the read-only state (no free plan since 2026-12-19); without trialEndsAt it would be a trial.
  const user = async (plan: string) => { const _id = id(); await db.collection('users').insertOne({ _id, name: plan, email: `${_id}@check.test`, plan, createdAt: now, ...(plan === 'free' ? { trialEndsAt: new Date(0) } : {}) }); return _id; };

  const freeOwner = await user('free');
  const proOwner = await user('pro');
  const proMember = await user('pro');
  const freeMember = await user('free');
  const freeWs = id();
  const proWs = id();
  await db.collection('workspaces').insertMany([
    { _id: freeWs, name: 'Free team', ownerId: freeOwner, members: [{ userId: freeOwner, role: 'owner' }, { userId: proMember, role: 'editor' }], createdAt: now },
    { _id: proWs, name: 'Pro team', ownerId: proOwner, members: [{ userId: proOwner, role: 'owner' }, { userId: freeMember, role: 'editor' }], createdAt: now },
  ]);
  const show = async (userId: unknown, workspaceId?: unknown) => { const _id = id(); await db.collection('projects').insertOne({ _id, name: 'Show', userId, ...(workspaceId ? { workspaceId } : {}), createdAt: now }); return _id; };
  const gate = async (projectId: unknown) => { const payer = await showPayerId(projectId); return { payer, allowed: payer ? proCodecGateFor(await planFor(payer), true).allowed : false }; };

  const memberShowInFree = await gate(await show(proMember, freeWs));
  t('a Pro member\'s show in a Free owner\'s workspace is refused (the owner pays)', memberShowInFree.payer === String(freeOwner) && !memberShowInFree.allowed, JSON.stringify(memberShowInFree));
  const memberShowInPro = await gate(await show(freeMember, proWs));
  t('a Free member\'s show in a Pro owner\'s workspace is allowed', memberShowInPro.payer === String(proOwner) && memberShowInPro.allowed, JSON.stringify(memberShowInPro));
  const personalPro = await gate(await show(proMember));
  t('a personal show follows its maker (Pro)', personalPro.payer === String(proMember) && personalPro.allowed);
  const personalFree = await gate(await show(freeMember));
  t('a personal show follows its maker (Free)', personalFree.payer === String(freeMember) && !personalFree.allowed);
  t('a show that does not exist has no payer (Free)', (await showPayerId(id())) === null && (await showPayerId('not-an-id')) === null);
  t('a workspace show whose workspace is gone has no payer', (await showPayerId(await show(proMember, id()))) === null);
  t('payerOf never falls back to the maker inside a workspace', payerOf({ userId: proMember, workspaceId: freeWs }, null) === null);
}

main()
  .catch((error: Error) => { failed++; process.stdout.write(`FAIL ${error.message}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(failed ? `${failed} failed\n` : 'pro-codec-plan: all passed\n');
    process.exit(failed ? 1 : 0);
  });
