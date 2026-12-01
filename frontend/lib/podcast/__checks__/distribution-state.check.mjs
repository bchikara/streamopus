// Run: node --experimental-strip-types lib/podcast/__checks__/distribution-state.check.mjs
// The Distribution tab's words (lib/podcast/distributionState.ts): the chip on each directory row
// (Live, Submitted, Ready, what blocks it, apps that follow Apple), the checklist summary, the
// owner-email line for each mode, and which apps still wait on an emailed code; plus the
// podcast page's ?tab= reading (lib/podcast/tabs.ts).
const S = await import('../distributionState.ts');
const T = await import('../tabs.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const dir = (over = {}) => ({ id: 'spotify', name: 'Spotify', submitUrl: 'https://s', via: 'direct', verify: 'email-code', steps: ['a'], wait: 'w', ready: true, blocking: [], status: 'not-submitted', ...over });
t('ready', S.directoryChip(dir()).label === 'Ready to submit' && S.directoryChip(dir()).tone === 'ready');
t('one blocker named', S.directoryChip(dir({ ready: false, blocking: [{ id: 'ownerEmail', label: 'Owner email' }] })).label === 'Needs owner email');
t('several blockers counted', S.directoryChip(dir({ ready: false, blocking: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })).label === '2 things to fix');
t('submitted wins over readiness', S.directoryChip(dir({ status: 'submitted', ready: false, blocking: [{ id: 'a', label: 'A' }] })).label === 'Submitted');
t('live', S.directoryChip(dir({ status: 'live' })).tone === 'done');
t('follows Apple', S.directoryChip(dir({ via: 'apple', submitUrl: undefined })).label === 'Follows Apple');

const line = (state) => ({ id: state, label: state, state, detail: '' });
t('summary pass', S.checklistSummary([line('pass')]).state === 'pass');
t('summary warn', S.checklistSummary([line('pass'), line('warn')]).text.includes('1 thing'));
t('summary fail wins', S.checklistSummary([line('warn'), line('fail'), line('fail')]).text.startsWith('2 problems stop'));

t('no email', S.emailLine({ mode: 'always', hasEmail: false, visible: false }).startsWith('No owner email'));
t('always names the address', S.emailLine({ mode: 'always', hasEmail: true, visible: true, address: 'a@b.c' }).includes('a@b.c'));
t('hidden', S.emailLine({ mode: 'hidden', hasEmail: true, visible: false }).startsWith('Hidden'));
t('temporary days left', S.emailLine({ mode: 'temporary', hasEmail: true, visible: true, daysLeft: 1 }).includes('1 more day,'));
t('temporary ran out', S.emailLine({ mode: 'temporary', hasEmail: true, visible: false, daysLeft: 0 }).includes('hidden again'));
t('needsEmail skips live and account apps', S.needsEmail([dir(), dir({ id: 'y', status: 'live' }), dir({ id: 'apple', verify: 'account' })]).length === 1);

t('tab default', T.podcastTabOf(undefined) === 'episodes' && T.podcastTabOf('nope') === 'episodes');
t('tab distribution', T.podcastTabOf('distribution') === 'distribution');

console.log(`\ndistribution-state: ${fail ? fail + ' failed' : 'all passed'}`);
process.exit(fail ? 1 : 0);
