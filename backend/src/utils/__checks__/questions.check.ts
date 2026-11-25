// Standalone check for studio Q&A (utils/questions.ts, utils/interactState.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/questions.check.ts
//
// Asserts: asking (length, closed, anonymous only when allowed, waiting for approval when moderated, the crew's
// own questions skip the queue); upvotes (toggle, not your own, not on unseen questions); ordering (pinned,
// then votes, oldest first on ties, answered last); who sees what (hidden never, own pending only, no author
// ids); moderation, answering, pinning and settings are crew-only; hiding takes a question off air; burst limits.

import { allowBurst, askQuestion, canModerate, DEFAULT_QA, orderQuestions, questionsFor, toggleUpvote, type Question } from '../questions';
import { airGraphic, applyInteract, emptyInteract, parseInteractAction, type Caller, type InteractState } from '../interactState';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const ask = (text: unknown, opts: { qa?: typeof DEFAULT_QA; anonymous?: unknown; crew?: boolean; list?: Question[]; author?: string } = {}) =>
  askQuestion(opts.list ?? [], opts.qa ?? DEFAULT_QA, { authorId: opts.author ?? 'g1', name: 'Gia', text, anonymous: opts.anonymous, now: 5, id: 'q1' }, opts.crew ?? false);

// Asking
t('too short refused', !ask('hi').ok && !ask('   ').ok && !ask(7).ok);
t('text cleaned and capped', (() => { const r = ask(`What\nnext?${' x'.repeat(400)}`); return r.ok && !r.value.text.includes('\n') && r.value.text.length === 300; })());
t('closed Q&A refuses', !ask('A real question?', { qa: { ...DEFAULT_QA, open: false } }).ok);
t('anonymous refused unless allowed', !ask('A real question?', { anonymous: true }).ok);
const anon = ask('A real question?', { anonymous: true, qa: { ...DEFAULT_QA, anonymous: true } });
t('anonymous allowed carries no name', anon.ok && anon.value.name === '' && anon.value.anonymous);
t('unmoderated: approved at once', (() => { const r = ask('A real question?'); return r.ok && r.value.status === 'approved'; })());
t('moderated: waits', (() => { const r = ask('A real question?', { qa: { ...DEFAULT_QA, moderate: true } }); return r.ok && r.value.status === 'pending'; })());
t('moderated: the crew skip the queue', (() => { const r = ask('A real question?', { qa: { ...DEFAULT_QA, moderate: true }, crew: true }); return r.ok && r.value.status === 'approved'; })());
const q = (id: string, at: number, votes: string[], extra: Partial<Question> = {}): Question => ({ id, text: id, authorId: `a-${id}`, name: id, anonymous: false, at, upvoters: votes, status: 'approved', answered: false, answeredAt: null, ...extra });
const ten = Array.from({ length: 10 }, (_, i) => q(`m${i}`, i, [], { authorId: 'g1' }));
t('ten waiting questions per person', !ask('One more question?', { list: ten }).ok && ask('One more question?', { list: ten, author: 'g2' }).ok);

// Upvotes
const base = q('a', 1, []);
const up = toggleUpvote(base, 'u1');
t('upvote adds', up.ok && up.value.upvoters.length === 1);
const down = up.ok ? toggleUpvote(up.value, 'u1') : up;
t('second upvote takes it back', down.ok && down.value.upvoters.length === 0);
t('cannot upvote your own', !toggleUpvote(base, 'a-a').ok);
t('cannot upvote a waiting or hidden question', !toggleUpvote({ ...base, status: 'pending' }, 'u1').ok && !toggleUpvote({ ...base, status: 'hidden' }, 'u1').ok);

// Ordering
const list = [q('old', 1, ['x']), q('top', 3, ['x', 'y']), q('new', 2, ['z']), q('done', 0, ['x', 'y', 'z'], { answered: true, answeredAt: 9 }), q('done2', 0, [], { answered: true, answeredAt: 12 }), q('pin', 9, [])];
const order = orderQuestions(list, 'pin').map((x) => x.id).join(',');
t('pinned, then votes, ties oldest first, answered last (latest answered first)', order === 'pin,top,old,new,done2,done', order);

// Views
const mixed = [q('ok', 1, ['g2']), q('wait-mine', 2, [], { status: 'pending', authorId: 'g1' }), q('wait-other', 3, [], { status: 'pending' }), q('gone', 4, [], { status: 'hidden', authorId: 'g1' }), q('anon', 5, [], { anonymous: true, name: '' })];
const g = questionsFor(mixed, null, { me: 'g1', crew: false });
t('guest sees approved and own waiting only', g.map((x) => x.id).sort().join(',') === 'anon,ok,wait-mine');
t('crew see every question', questionsFor(mixed, null, { me: 'host', crew: true }).length === 5);
t('no author ids or voter lists leave the server', !JSON.stringify(questionsFor(mixed, null, { me: 'host', crew: true })).match(/authorId|upvoters|a-ok/));
const g2 = questionsFor(mixed, null, { me: 'g2', crew: false }).find((x) => x.id === 'ok');
t('my upvote is marked', g2?.upvoted === true && g2.votes === 1);
t('mine is marked', g.find((x) => x.id === 'wait-mine')?.mine === true);

// Reducer permissions
t('canModerate: host and producer only', canModerate('host') && canModerate('producer') && !canModerate('guest') && !canModerate(null));
let n = 0;
const who = (role: Caller['role'], userId: string): Caller => ({ role, userId, name: userId, now: 100 + n, newId: () => `id${++n}` });
const run = (s: InteractState, raw: unknown, c: Caller) => {
  const a = parseInteractAction(raw);
  return a ? applyInteract(s, a, c) : { ok: false as const, message: 'parse' };
};
const must = (s: InteractState, raw: unknown, c: Caller): InteractState => {
  const r = run(s, raw, c);
  if (!r.ok) throw new Error(r.message);
  return r.state;
};
let st = must(emptyInteract(), { type: 'qa:settings', moderate: true, anonymous: true }, who('producer', 'p1'));
t('guest cannot change Q&A settings', !run(st, { type: 'qa:settings', open: false }, who('guest', 'g1')).ok);
st = must(st, { type: 'qa:ask', text: 'When is the next show?', anonymous: true }, who('guest', 'g1'));
const qid = st.questions[0].id;
t('moderated question waits', st.questions[0].status === 'pending');
t('guest cannot approve', !run(st, { type: 'qa:status', id: qid, status: 'approved' }, who('guest', 'g2')).ok);
t('guest cannot approve their own', !run(st, { type: 'qa:status', id: qid, status: 'approved' }, who('guest', 'g1')).ok);
t('a stranger (no role) cannot ask', !run(st, { type: 'qa:ask', text: 'Who am I?' }, who(null, 'x')).ok);
t('cannot pin a waiting question', !run(st, { type: 'qa:pin', id: qid }, who('host', 'h')).ok);
st = must(st, { type: 'qa:status', id: qid, status: 'approved' }, who('producer', 'p1'));
st = must(st, { type: 'qa:upvote', id: qid }, who('guest', 'g2'));
t('guest upvote counted', st.questions[0].upvoters.length === 1);
t('guest cannot mark answered', !run(st, { type: 'qa:answered', id: qid, answered: true }, who('guest', 'g2')).ok);
t('guest cannot pin', !run(st, { type: 'qa:pin', id: qid }, who('guest', 'g2')).ok);
t('guest cannot put a question on air', !run(st, { type: 'air', target: { kind: 'question', id: qid } }, who('guest', 'g2')).ok);
st = must(st, { type: 'qa:pin', id: qid }, who('host', 'h'));
st = must(st, { type: 'air', target: { kind: 'question', id: qid } }, who('host', 'h'));
const air = airGraphic(st);
t('on-air card: anonymous has no name', air?.kind === 'question' && air.text === 'When is the next show?' && air.name === '');
st = must(st, { type: 'qa:answered', id: qid, answered: true }, who('host', 'h'));
t('answered keeps its time', st.questions[0].answered && st.questions[0].answeredAt !== null);
const hidden = run(st, { type: 'qa:status', id: qid, status: 'hidden' }, who('producer', 'p1'));
t('hiding unpins and takes it off air', hidden.ok && hidden.state.pinned === null && hidden.state.air === null && hidden.air);
st = must(st, { type: 'qa:settings', open: false }, who('host', 'h'));
t('closed Q&A refuses through the reducer', !run(st, { type: 'qa:ask', text: 'Still there?' }, who('guest', 'g3')).ok);
t('every change bumps rev', st.rev > 0);

// Burst limit
let stamps: number[] = [];
for (const at of [0, 1, 2]) stamps = allowBurst(stamps, at, 3, 1000) ?? stamps;
t('burst: the fourth inside the window refused', allowBurst(stamps, 3, 3, 1000) === null);
t('burst: allowed again once the window passes', allowBurst(stamps, 1001, 3, 1000) !== null);

process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
process.exit(failed ? 1 : 0);
