// Standalone check for the host changing someone's seat and the producer cap (utils/roleChange.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/role-change.check.ts
//
// Asserts: only the host changes roles; never while recording; guest -> producer needs a real account
// and a free seat on the plan (only refused when the limit is enforced); producer -> guest always works
// outside a take; the plan numbers are Free 1, Creator 1, Pro 3, Business 10 (owner 2026-11-25: Free gets one seat).

import { PLANS } from '../../config/plans';
import { NEEDS_ACCOUNT_MESSAGE, producerCapVerdict, producerLimitMessage, RECORDING_MESSAGE, roleChangeVerdict, type RoleChangeInput } from '../roleChange';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL ' }${name}\n`);
};

const pro = { enforced: true, limit: 3, planName: 'Pro' };
const base: RoleChangeInput = { callerRole: 'host', targetRole: 'guest', to: 'producer', recording: false, realAccount: true, producersNow: 0, cap: pro };
const v = (over: Partial<RoleChangeInput>) => roleChangeVerdict({ ...base, ...over });
const code = (over: Partial<RoleChangeInput>) => { const r = v(over); return r.ok ? 'ok' : r.code; };

t('host promotes a signed-in guest', v({}).ok);
t('host demotes a producer', code({ targetRole: 'producer', to: 'guest' }) === 'ok');
t('a producer cannot change roles', code({ callerRole: 'producer' }) === 'not-host');
t('a guest cannot change roles', code({ callerRole: 'guest' }) === 'not-host');
t('nobody on the crew: refused', code({ targetRole: null }) === 'not-crew');
t('same role: refused', code({ targetRole: 'producer' }) === 'unchanged');

const rec = v({ recording: true });
t('never while recording (promote)', !rec.ok && rec.code === 'recording' && rec.status === 409 && rec.message === RECORDING_MESSAGE);
t('never while recording (demote)', code({ targetRole: 'producer', to: 'guest', recording: true }) === 'recording');

const anon = v({ realAccount: false });
t('account-free guest cannot become producer', !anon.ok && anon.code === 'needs-account' && anon.message === NEEDS_ACCOUNT_MESSAGE);
t('demoting never needs an account', code({ targetRole: 'producer', to: 'guest', realAccount: false }) === 'ok');

const full = v({ producersNow: 3 });
t('cap reached: refused with the plan name', !full.ok && full.code === 'producer-limit' && full.status === 402 && full.message === 'This show has reached its producer limit on the Pro plan');
t('one seat left: allowed', v({ producersNow: 2 }).ok);
t('cap not enforced: allowed over the limit', v({ producersNow: 9, cap: { ...pro, enforced: false } }).ok);
t('demote ignores the cap', code({ targetRole: 'producer', to: 'guest', producersNow: 99 }) === 'ok');

t('free plan allows one producer and refuses a second when enforced', producerCapVerdict({ enforced: true, limit: PLANS.free.producers, planName: 'Free' }, 0).ok && !producerCapVerdict({ enforced: true, limit: PLANS.free.producers, planName: 'Free' }, 1).ok);
t('producer limit message', producerLimitMessage('Creator') === 'This show has reached its producer limit on the Creator plan');
t('plan numbers', PLANS.free.producers === 1 && PLANS.creator.producers === 1 && PLANS.pro.producers === 3 && PLANS.business.producers === 10);

if (failed) {
  process.stdout.write(`\n${failed} failed\n`);
  process.exit(1);
}
process.stdout.write('\nall role-change checks passed\n');
