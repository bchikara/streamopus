// Run: node --experimental-strip-types lib/studio/__checks__/interact.check.mjs
// Polls and Q&A on the client (lib/studio/interact.ts) and on the stream (lib/stage/interactAir.ts + lib/stage/show.ts):
// state shape checks, the poll badge, the composer's ready rule, the on-air graphic read safely, and the graphic
// drawn as one locked overlay layer that Clean feed hides and the saved scene never keeps.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { draftReady, needsMe, openPoll, readInteract, waitingCount } = await import('../interact.ts');
const { airOfLayer, interactLayers, readAir } = await import('../../stage/interactAir.ts');
const { applyShow } = await import('../../stage/show.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const view = { sessionId: 's', polls: [{ id: 'p', kind: 'single', question: 'Q', options: [], quiz: false, status: 'open', showResults: true, openedAt: 1, mine: null, results: null }], questions: [{ id: 'q', status: 'pending' }, { id: 'r', status: 'approved' }], qa: { anonymous: false, moderate: true, open: true }, air: null, leaderboard: [], rev: 1 };
t('state read', readInteract(view)?.sessionId === 's');
t('bad state refused', readInteract({ sessionId: 's' }) === null && readInteract(null) === null);
t('open poll found', openPoll(view)?.id === 'p');
t('badge while I have not voted', needsMe(view));
t('no badge after voting', !needsMe({ ...view, polls: [{ ...view.polls[0], mine: ['a'] }] }));
t('no badge without an open poll', !needsMe({ ...view, polls: [{ ...view.polls[0], status: 'closed' }] }) && !needsMe(null));
t('waiting questions counted', waitingCount(view) === 1);

t('draft: question needed', !draftReady('single', ' ', ['a', 'b'], false, []));
t('draft: two different answers', draftReady('single', 'Q', ['a', 'b', ''], false, []) && !draftReady('single', 'Q', ['a', 'A'], false, []) && !draftReady('multi', 'Q', ['a', ''], false, []));
t('draft: word cloud needs only a question', draftReady('words', 'Q', [], false, []));
t('draft: quiz needs a right answer on a filled answer', !draftReady('single', 'Q', ['a', 'b'], true, []) && !draftReady('single', 'Q', ['a', 'b', ''], true, [2]) && draftReady('single', 'Q', ['a', 'b'], true, [1]));
t('draft: one-answer quiz has exactly one', !draftReady('single', 'Q', ['a', 'b'], true, [0, 1]) && draftReady('multi', 'Q', ['a', 'b'], true, [0, 1]));

const pollAir = { kind: 'poll', id: 'p1', question: 'Tea or coffee?', pollKind: 'single', status: 'open', quiz: false, voters: 3, options: [{ label: 'Tea', votes: 2, pct: 67, correct: false }, { label: 'Coffee', votes: 1, pct: 33, correct: false }], words: [] };
t('air: poll read', readAir(pollAir)?.kind === 'poll');
t('air: question read', readAir({ kind: 'question', id: 'q', text: 'Why?', name: 'Ana' })?.name === 'Ana');
t('air: junk is null', readAir({ kind: 'poll' }) === null && readAir({ kind: 'question', id: 'q', text: '' }) === null && readAir('x') === null);
t('air: percent capped', readAir({ ...pollAir, options: [{ label: 'x', votes: 1, pct: 500 }] }).options[0].pct === 100);
const [pl] = interactLayers(pollAir, false);
t('poll layer: locked widget of kind poll', pl.type === 'widget' && pl.locked && pl.props.kind === 'poll' && pl.props.accent === '@accent');
t('poll layer: carries the graphic', airOfLayer(pl.props)?.question === 'Tea or coffee?');
t('poll layer: inside the canvas', pl.x + pl.w <= 100 && pl.y >= 0 && pl.y + pl.h <= 100);
const [ql] = interactLayers({ kind: 'question', id: 'q', text: 'Why?', name: '' }, false);
const [qlUp] = interactLayers({ kind: 'question', id: 'q', text: 'Why?', name: '' }, true);
t('question layer: lower third, lifted over a fired lower third', ql.props.kind === 'question' && ql.y > qlUp.y);
t('nothing on air: no layer', interactLayers(null, false).length === 0);

const scene = { id: 's', name: 'Live', layers: [] };
const show = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 1, endsAt: null, remainingMs: 1 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '', interact: pollAir };
const out = applyShow(scene, show, { now: 0, offset: 0, moment: null });
t('show: the poll is drawn on top', out.layers.some((l) => l.props.kind === 'poll'));
t('show: the saved scene is untouched', scene.layers.length === 0);
t('show: clean feed hides it', !applyShow(scene, { ...show, clean: true }, { now: 0, offset: 0, moment: null }).layers.some((l) => l.props.kind === 'poll'));
t('show: older state without interact still works', applyShow(scene, { ...show, interact: undefined }, { now: 0, offset: 0, moment: null }).layers.length === 0);

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
