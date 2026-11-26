// Standalone check for live polls (utils/polls.ts, utils/interactState.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/polls.check.ts
//
// Asserts: drafts are validated; single-answer and multi-answer tallies; one vote per person, a changed vote
// replaces the old one; votes refused before launch and after close; word-cloud words normalised and counted once
// per voter; quiz scoring and the leaderboard; launching one poll closes another; only the crew run polls; voters
// see results only when allowed, and a quiz's right answer only after it closes; the on-air graphic.

import { ballotCorrect, castVote, leaderboard, makePoll, normalizeWord, normalizeWords, parsePollDraft, tallyPoll, type Poll } from '../polls';
import { airGraphic, applyInteract, emptyInteract, interactView, parseInteractAction, type Caller, type InteractState } from '../interactState';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL ' }${name}${extra ? `  ${extra}` : ''}\n`);
};

let n = 0;
const newId = () => `id${++n}`;
const draft = (raw: unknown) => {
  const d = parsePollDraft(raw);
  if (!d.ok) throw new Error(d.message);
  return d.value;
};
const open = (p: Poll): Poll => ({ ...p, status: 'open' });
const vote = (p: Poll, user: string, choice: unknown): Poll => {
  const r = castVote(p, user, choice);
  if (!r.ok) throw new Error(r.message);
  return r.poll;
};

// Drafts
t('no question refused', !parsePollDraft({ kind: 'single', question: ' ', options: ['a', 'b'] }).ok);
t('one option refused', !parsePollDraft({ kind: 'single', question: 'Q', options: ['a', ''] }).ok);
t('duplicate options refused', !parsePollDraft({ kind: 'single', question: 'Q', options: ['Yes', 'yes'] }).ok);
t('eleven options refused', !parsePollDraft({ kind: 'multi', question: 'Q', options: Array.from({ length: 11 }, (_, i) => `o${i}`) }).ok);
t('unknown kind refused', !parsePollDraft({ kind: 'rank', question: 'Q', options: ['a', 'b'] }).ok);
t('quiz without a right answer refused', !parsePollDraft({ kind: 'single', question: 'Q', options: ['a', 'b'], quiz: true, correct: [] }).ok);
t('one-answer quiz with two right answers refused', !parsePollDraft({ kind: 'single', question: 'Q', options: ['a', 'b'], quiz: true, correct: [0, 1] }).ok);
t('word cloud needs no options', parsePollDraft({ kind: 'words', question: 'One word for today?' }).ok);

// Single answer
const single = open(makePoll(draft({ kind: 'single', question: 'Tea or coffee?', options: ['Tea', 'Coffee', 'Water'] }), 1, newId));
const [tea, coffee, water] = single.options.map((o) => o.id);
let s1 = vote(vote(vote(single, 'u1', tea), 'u2', coffee), 'u3', tea);
let r = tallyPoll(s1);
t('single: three voters', r.voters === 3);
t('single: counts per option', r.options[0].votes === 2 && r.options[1].votes === 1 && r.options[2].votes === 0);
t('single: percent of voters', r.options[0].pct === 67 && r.options[1].pct === 33);
s1 = vote(vote(s1, 'u1', tea), 'u1', tea);
t('one vote per person (voting again counts once)', tallyPoll(s1).voters === 3 && tallyPoll(s1).options[0].votes === 2);
s1 = vote(s1, 'u1', water);
r = tallyPoll(s1);
t('changing a vote moves it', r.options[0].votes === 1 && r.options[2].votes === 1 && r.voters === 3);
t('single: two answers refused', !castVote(s1, 'u4', [tea, coffee]).ok);
t('single: unknown option refused', !castVote(s1, 'u4', 'nope').ok);
t('single: an unknown option next to a known one refused', !castVote(s1, 'u4', [tea, 'nope']).ok);
t('draft poll refuses votes', !castVote({ ...single, status: 'draft' }, 'u1', tea).ok);
t('closed poll refuses votes', !castVote({ ...single, status: 'closed' }, 'u1', tea).ok);
t('no voter id refused', !castVote(single, '', tea).ok);

// Multiple answers
const multi = open(makePoll(draft({ kind: 'multi', question: 'Which topics?', options: ['AI', 'Audio', 'Video'] }), 1, newId));
const [ai, audio, video] = multi.options.map((o) => o.id);
let m = vote(vote(multi, 'u1', [ai, audio]), 'u2', [ai]);
r = tallyPoll(m);
t('multi: counts each pick', r.options[0].votes === 2 && r.options[1].votes === 1 && r.options[2].votes === 0);
t('multi: percent of voters can add past 100', r.options[0].pct === 100 && r.options[1].pct === 50);
t('multi: duplicate picks count once', tallyPoll(vote(multi, 'u9', [ai, ai])).options[0].votes === 1);
m = vote(m, 'u1', [video]);
t('multi: changed vote replaces the whole ballot', tallyPoll(m).options[0].votes === 1 && tallyPoll(m).options[2].votes === 1 && tallyPoll(m).voters === 2);
t('multi: empty ballot refused', !castVote(multi, 'u3', []).ok);

// Word cloud
t('word: case and spaces', normalizeWord('  PiZZa  ') === 'pizza');
t('word: punctuation trimmed at the ends', normalizeWord('"Pizza!"') === 'pizza' && normalizeWord('...ok?') === 'ok');
t('word: inner spaces collapse', normalizeWord('new   york') === 'new york');
t('word: unicode compatibility forms fold', normalizeWord('ｃａｆé') === 'café');
t('word: inner punctuation kept', normalizeWord("rock'n'roll") === "rock'n'roll");
t('word: emoji and symbols only is empty', normalizeWord('!!!') === '' && normalizeWord('  ') === '');
t('word: capped at 30', normalizeWord('a'.repeat(50)).length === 30);
t('word: non-string is empty', normalizeWord(5) === '');
t('words: deduped, max three', JSON.stringify(normalizeWords(['Pizza', 'pizza!', 'Tacos', 'Ramen', 'Sushi'])) === '["pizza","tacos","ramen"]');
t('words: none usable is null', normalizeWords(['', '!!']) === null && normalizeWords(42) === null);
const cloud = open(makePoll(draft({ kind: 'words', question: 'Lunch?' }), 1, newId));
const w = vote(vote(vote(cloud, 'u1', ['Pizza', 'tacos']), 'u2', 'PIZZA'), 'u3', ['ramen']);
r = tallyPoll(w);
t('cloud: counted once per voter, most first', r.words[0].text === 'pizza' && r.words[0].count === 2);
t('cloud: ties sorted by text', r.words[1].text === 'ramen' && r.words[2].text === 'tacos');
t('cloud: changed answer replaces', tallyPoll(vote(w, 'u2', 'tacos')).words[0].text === 'tacos' && tallyPoll(vote(w, 'u2', 'tacos')).words[0].count === 2);

// Quiz
const quiz = makePoll(draft({ kind: 'multi', question: 'Primes?', options: ['2', '4', '5'], quiz: true, correct: [0, 2] }), 1, newId);
const [two, four, five] = quiz.options.map((o) => o.id);
t('quiz: every right answer and nothing else', ballotCorrect(quiz, [five, two]) && !ballotCorrect(quiz, [two]) && !ballotCorrect(quiz, [two, four, five]));
const q1 = { ...vote(vote(open(quiz), 'u1', [two, five]), 'u2', [two]), status: 'closed' as const };
const q2Base = makePoll(draft({ kind: 'single', question: 'Even?', options: ['2', '3'], quiz: true, correct: [0] }), 1, newId);
const q2 = { ...vote(vote(open(q2Base), 'u1', q2Base.options[1].id), 'u2', q2Base.options[0].id), status: 'closed' as const };
const board = leaderboard([q1, q2, { ...open(quiz) }], { u1: 'Ana', u2: 'Ben' });
t('leaderboard: tie sorted by name', board.length === 2 && board[0].name === 'Ana' && board[0].score === 1 && board[1].score === 1);
t('leaderboard: counts answered', board[0].answered === 2);
t('leaderboard: open quizzes do not count', leaderboard([open(quiz)], {}).length === 0);

// Reducer: roles, one open poll at a time, views
let ids = 0;
const crew = (userId = 'host'): Caller => ({ role: 'host', userId, name: 'Host', now: 10, newId: () => `p${++ids}` });
const guest = (userId: string): Caller => ({ role: 'guest', userId, name: userId, now: 20, newId: () => `g${++ids}` });
const act = (s: InteractState, raw: unknown, c: Caller): InteractState => {
  const a = parseInteractAction(raw);
  if (!a) throw new Error('parse failed');
  const out = applyInteract(s, a, c);
  if (!out.ok) throw new Error(out.message);
  return out.state;
};
const refused = (s: InteractState, raw: unknown, c: Caller): boolean => {
  const a = parseInteractAction(raw);
  return !a || !applyInteract(s, a, c).ok;
};
let st = act(emptyInteract(), { type: 'poll:create', draft: { kind: 'single', question: 'A?', options: ['x', 'y'], showResults: false } }, crew());
st = act(st, { type: 'poll:create', draft: { kind: 'single', question: 'B?', options: ['x', 'y'], quiz: true, correct: [1] } }, crew());
const [pa, pb] = st.polls;
t('guest cannot create a poll', refused(st, { type: 'poll:create', draft: { kind: 'words', question: 'Q' } }, guest('g1')));
t('guest cannot launch', refused(st, { type: 'poll:launch', id: pa.id }, guest('g1')));
t('nobody (no role) cannot vote', refused(st, { type: 'poll:vote', id: pa.id, choice: pa.options[0].id }, { ...guest('g1'), role: null }));
t('guests do not see drafts', interactView(st, { me: 'g1', crew: false }).polls.length === 0);
st = act(st, { type: 'poll:launch', id: pa.id }, crew());
st = act(st, { type: 'poll:vote', id: pa.id, choice: pa.options[0].id }, guest('g1'));
let gv = interactView(st, { me: 'g1', crew: false }).polls[0];
t('guest sees their own vote', gv.mine?.[0] === pa.options[0].id);
t('results hidden from voters when the poll keeps them back', gv.results === null);
t('crew always see results', interactView(st, { me: 'host', crew: true }).polls[0].results?.voters === 1);
t('no voter ids in any view', !JSON.stringify(interactView(st, { me: 'host', crew: true })).includes('"g1"'));
st = act(st, { type: 'poll:launch', id: pb.id }, crew());
t('launching another poll closes the open one', st.polls[0].status === 'closed' && st.polls[1].status === 'open');
gv = interactView(st, { me: 'g1', crew: false }).polls[0];
t('closed poll shows its results to everyone', gv.results?.voters === 1);
st = act(st, { type: 'poll:vote', id: pb.id, choice: pb.options[1].id }, guest('g2'));
const qv = interactView(st, { me: 'g2', crew: false }).polls[1];
t('quiz: the right answer is hidden while open', qv.results !== null && qv.results.options.every((o) => !o.correct));
t('guest cannot put a poll on air', refused(st, { type: 'air', target: { kind: 'poll', id: pb.id } }, guest('g2')));
st = act(st, { type: 'air', target: { kind: 'poll', id: pb.id } }, crew());
let air = airGraphic(st);
t('on-air poll: live counts, no right answer yet', air?.kind === 'poll' && air.voters === 1 && air.options.every((o) => !o.correct));
st = act(st, { type: 'poll:close', id: pb.id }, crew());
air = airGraphic(st);
t('on-air quiz shows the right answer once closed', air?.kind === 'poll' && air.options[1].correct && !air.options[0].correct);
t('leaderboard in the view', interactView(st, { me: 'g2', crew: false }).leaderboard[0]?.name === 'g2');
st = act(st, { type: 'poll:delete', id: pb.id }, crew());
t('deleting the aired poll takes it off air', st.air === null && airGraphic(st) === null);
t('draft cannot go on air', refused(act(st, { type: 'poll:create', draft: { kind: 'words', question: 'W' } }, crew()), { type: 'air', target: { kind: 'poll', id: `p${ids}` } }, crew()));
t('bad action shapes refused', parseInteractAction({ type: 'poll:vote' }) === null && parseInteractAction({ type: 'air', target: { kind: 'x', id: 'a' } }) === null && parseInteractAction('x') === null);

process.stdout.write(`\n${failed ? `${failed} FAILED` : 'ALL PASS'}\n`);
process.exit(failed ? 1 : 0);
