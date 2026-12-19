// Standalone check for Studio Mode's shared next scene (utils/nextScene.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/next-scene.check.ts
//
// Asserts: only the host or a producer lines up or clears; the scene must be in the live setup;
// lining up the on-air scene clears the pick; a pick stops counting when the setup changes, its
// scene leaves the setup, or it goes on air; stored values are read back safely.

import { currentNext, lineUp, mayLineUp, readNextScene, type LiveSetupView } from '../nextScene';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const live: LiveSetupView = { setupId: 'set1', sceneId: 'a', scenes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
const base = { live, by: 'u1', byName: 'Yash', now: 5 };

t('host may line up', mayLineUp('host'));
t('producer may line up', mayLineUp('producer'));
t('guest may not', !mayLineUp('guest'));
t('outsider may not', !mayLineUp(null));

const ok = lineUp({ ...base, role: 'producer', sceneId: 'b' });
t('producer lines up B', ok.ok && ok.next?.sceneId === 'b' && ok.next.setupId === 'set1' && ok.next.byName === 'Yash' && ok.next.by === 'u1');
const host = lineUp({ ...base, role: 'host', sceneId: 'c' });
t('host lines up C', host.ok && host.next?.sceneId === 'c');
t('guest refused', !lineUp({ ...base, role: 'guest', sceneId: 'b' }).ok);
t('guest cannot clear either', !lineUp({ ...base, role: 'guest', sceneId: null }).ok);
t('outsider refused', !lineUp({ ...base, role: null, sceneId: 'b' }).ok);
t('scene not in the live setup refused', !lineUp({ ...base, role: 'host', sceneId: 'zzz' }).ok);
t('non-string scene refused', !lineUp({ ...base, role: 'host', sceneId: 42 }).ok);
t('empty scene refused', !lineUp({ ...base, role: 'host', sceneId: '' }).ok);
t('no live setup refused', !lineUp({ ...base, live: null, role: 'host', sceneId: 'b' }).ok);
const clear = lineUp({ ...base, role: 'producer', sceneId: null });
t('null clears the pick', clear.ok && clear.next === null);
const onAir = lineUp({ ...base, role: 'host', sceneId: 'a' });
t('lining up the on-air scene clears the pick', onAir.ok && onAir.next === null);
const long = lineUp({ ...base, byName: 'x'.repeat(500), role: 'host', sceneId: 'b' });
t('name is bounded', long.ok && (long.next?.byName.length ?? 0) <= 80);

const next = { setupId: 'set1', sceneId: 'b', by: 'u1', byName: 'Yash', at: 5 };
t('pick counts while live', currentNext(next, live) === next);
t('setup changed: cleared', currentNext(next, { ...live, setupId: 'set2' }) === null);
t('scene removed from the list: cleared', currentNext(next, { ...live, scenes: [{ id: 'a' }, { id: 'c' }] }) === null);
t('went on air (Transition): cleared', currentNext(next, { ...live, sceneId: 'b' }) === null);
t('no live setup: cleared', currentNext(next, null) === null);
t('nothing lined up stays nothing', currentNext(null, live) === null);
t('other scenes renamed or added: kept', currentNext(next, { ...live, scenes: [...live.scenes, { id: 'd' }] }) === next);

t('reads a stored pick', readNextScene(JSON.parse(JSON.stringify(next)))?.sceneId === 'b');
t('rejects junk', readNextScene('x') === null && readNextScene(null) === null && readNextScene({ setupId: 'a' }) === null);
t('rejects empty ids', readNextScene({ setupId: '', sceneId: 'b', by: 'u' }) === null);
t('missing name and time default', readNextScene({ setupId: 's', sceneId: 'b', by: 'u' })?.byName === '');

process.stdout.write(`next-scene: ${failed ? `${failed} failed` : 'ALL PASS'}\n`);
if (failed) process.exit(1);
