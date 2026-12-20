// Run: node --experimental-strip-types components/tape/library/repurpose/__checks__/make-all.check.mjs
// "Make all" on a take's drafts: AI or starter, what a refusal does next, which quote lines get cards, the summary.
const M = await import('../makeAllRules.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`); };

t('three steps: blog, newsletter, quote cards', M.initialSteps().map((s) => s.id).join(',') === 'blog,newsletter,quotes');
t('AI when set up, else the starter', M.writeMode(true) === 'ai' && M.writeMode(false) === 'starter');

const unavailable = M.afterRefusal({ code: 'ai-unavailable' }, 'ai');
t('no AI here: starter instead, said so', unavailable.next === 'starter' && /not on/.test(unavailable.note));
const limit = M.afterRefusal({ code: 'limit', message: 'You used this month of AI writing.' }, 'ai');
t('AI budget used up: starter instead (costs no AI), said so', limit.next === 'starter' && /limit reached/.test(limit.note));
t('a starter refused for the budget never loops', M.afterRefusal({ code: 'limit', message: 'x' }, 'starter').next === 'fail');
const ro = M.afterRefusal({ code: 'read-only', message: 'Your trial ended.' }, 'ai');
t('read-only plan stops the run with the server words', ro.next === 'stop' && ro.note === 'Your trial ended.');
t('hourly limit (no code) stops the run', M.afterRefusal({ message: 'That is a lot in one hour.' }, 'starter').next === 'stop');
t('no transcript fails this step only', M.afterRefusal({ code: 'no-transcript', message: 'Make the transcript first.' }, 'ai').next === 'fail');

const sugg = [
  { startSec: 10, endSec: 14, score: 50 }, { startSec: 30, endSec: 35, score: 90 }, { startSec: 50, endSec: 55, score: 70 },
  { startSec: 70, endSec: 75, score: 80 }, { startSec: 90, endSec: 92, score: 70 },
];
t('top quotes by score', M.pickQuotes(sugg, []).map((s) => s.startSec).join(',') === '30,70,50');
t('lines already on a card are skipped', M.pickQuotes(sugg, [30.4, 70]).map((s) => s.startSec).join(',') === '50,90,10');
t('fewer suggestions than asked gives what there is', M.pickQuotes(sugg.slice(0, 2), []).length === 2);

const steps = (states) => M.initialSteps().map((s, i) => ({ ...s, state: states[i] }));
t('summary waits while running', M.summary(steps(['done', 'running', 'waiting'])) === '');
t('summary all made', M.summary(steps(['done', 'done', 'done'])).startsWith('All made.'));
t('summary nothing new', M.summary(steps(['skipped', 'skipped', 'skipped'])).startsWith('Nothing new'));
t('summary with a failure', M.summary(steps(['done', 'failed', 'done'])) === '2 of 3 made. One step did not work; see why above.');

process.stdout.write(fail ? `\n${fail} FAILED\n` : '\nall passed\n');
process.exit(fail ? 1 : 0);
