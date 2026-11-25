// Standalone check for private talks and producer talkback kept in the studio store
// (services/talkStore.ts, services/talkback.ts, services/studioStore.ts), on a fake in-memory store.
//
//   run (from backend/):  npx tsx src/services/__checks__/studio-talks.check.ts
//
// Asserts: the talk rules (start, busy target, replace own, end); talks and talkback survive a
// "restart" (the store outlives the process state); values expire with the TTL; concurrent
// changes to one session are not lost; a bad stored value reads as empty.

import { memoryStore, setStudioStoreForChecks } from '../studioStore';
import { TALK_TTL_SECONDS, endTalksOf, startTalk, talksOf, withTalk, withoutTalksOf } from '../talkStore';
import { clearTalkbacksOf, setTalkbackTarget, setTalking, talkbacksOf, withTalking, withoutTalkbacksOf } from '../talkback';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

async function pureRules(): Promise<void> {
  t('start a talk', JSON.stringify(withTalk([], 'host', 'g1')) === JSON.stringify([{ by: 'host', with: 'g1' }]));
  t('busy target refused', withTalk([{ by: 'host', with: 'g1' }], 'p1', 'g1') === null);
  t('initiator of a talk is busy too', withTalk([{ by: 'host', with: 'g1' }], 'p1', 'host') === null);
  t('starting again replaces your own talk', JSON.stringify(withTalk([{ by: 'host', with: 'g1' }], 'host', 'g2')) === JSON.stringify([{ by: 'host', with: 'g2' }]));
  t('leaving ends talks on both sides', withoutTalksOf([{ by: 'host', with: 'g1' }, { by: 'p1', with: 'g2' }], 'g1').length === 1);
  t('talk press with no change is null', withTalking([{ by: 'p1', to: 'host', on: true }], 'p1', true) === null);
  t('first press defaults to the host', withTalking([], 'p1', true)?.[0]?.to === 'host');
  const cleared = withoutTalkbacksOf([{ by: 'p1', to: 'g1', on: true }, { by: 'p2', to: 'host', on: false }], 'g1');
  t('target left: talkback falls back to host, off', cleared?.find((x) => x.by === 'p1')?.to === 'host' && cleared?.find((x) => x.by === 'p1')?.on === false);
  t('nothing to clear is null', withoutTalkbacksOf([{ by: 'p2', to: 'host', on: false }], 'zz') === null);
}

async function storeBacked(): Promise<void> {
  let now = 1_000_000;
  const store = memoryStore(() => now);
  setStudioStoreForChecks(store);
  t('store: talk starts', await startTalk('s1', 'host', 'g1'));
  t('store: busy target refused', !(await startTalk('s1', 'p1', 'g1')));
  // A restart drops every module-level variable; only the store remains. Same store = same answer.
  setStudioStoreForChecks(store);
  t('store: talk survives a restart', JSON.stringify(await talksOf('s1')) === JSON.stringify([{ by: 'host', with: 'g1' }]));
  t('store: other sessions untouched', (await talksOf('s2')).length === 0);
  t('store: end reports a change', await endTalksOf('s1', 'g1'));
  t('store: end again reports none', !(await endTalksOf('s1', 'g1')));
  t('store: talk gone after end', (await talksOf('s1')).length === 0);

  await startTalk('s1', 'host', 'g1');
  now += (TALK_TTL_SECONDS + 1) * 1000;
  t('store: a talk nobody ended expires', (await talksOf('s1')).length === 0);

  await Promise.all([startTalk('s3', 'host', 'g1'), startTalk('s3', 'p1', 'g2'), startTalk('s3', 'p2', 'g3')]);
  t('store: concurrent starts all kept', (await talksOf('s3')).length === 3);

  await setTalkbackTarget('s1', 'p1', 'g1');
  t('talkback: press reports a change', await setTalking('s1', 'p1', true));
  t('talkback: same press reports none', !(await setTalking('s1', 'p1', true)));
  setStudioStoreForChecks(store);
  const tb = await talkbacksOf('s1');
  t('talkback: survives a restart', tb.length === 1 && tb[0].to === 'g1' && tb[0].on);
  t('talkback: target leaving resets it', await clearTalkbacksOf('s1', 'g1'));
  t('talkback: now aimed at host, off', (await talkbacksOf('s1'))[0]?.to === 'host' && !(await talkbacksOf('s1'))[0]?.on);
  t('talkback: producer leaving forgets it', (await clearTalkbacksOf('s1', 'p1')) && (await talkbacksOf('s1')).length === 0);

  await store.set('studio:talks:bad', '{not json', 60);
  t('store: unreadable value reads as no talks', (await talksOf('bad')).length === 0);
}

async function main(): Promise<void> {
  await pureRules();
  await storeBacked();
  process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
  process.exit(failed ? 1 : 0);
}

void main();
