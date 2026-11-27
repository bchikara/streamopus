// Standalone check for the live meeting assistant's rules (utils/meetingAssistant.ts): nothing started.
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-assistant.check.ts
//
// Asserts: questions are read as action items / summary / search, with "last N minutes" and
// "what did Sam say" picking lines; keyword search over the live transcript finds the lines, only
// the asked person's and only inside the window; action items so far come from the notes rules;
// who may ask (off for everyone, host-only, guests without an account never); settings and
// question bounds; the text shared to chat.

import {
  linesFor, mayAsk, parseAsk, readQuestion, readSettings, rulesAnswer, searchWords, shareText, spanOf, windowOf,
} from '../meetingAssistant';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

const people = [{ userId: 'u1', name: 'Riya Shah' }, { userId: 'u2', name: 'Sam Lee' }];
const min = 60_000;
const lines = [
  { id: 'l0', userId: 'u1', name: 'Riya Shah', startMs: 0, text: 'Welcome everyone, today we talk about pricing and the launch.' },
  { id: 'l1', userId: 'u2', name: 'Sam Lee', startMs: 2 * min, text: 'I think pricing should start at twenty nine dollars a month.' },
  { id: 'l2', userId: 'u1', name: 'Riya Shah', startMs: 5 * min, text: 'We agreed to launch in January.' },
  { id: 'l3', userId: 'u2', name: 'Sam Lee', startMs: 14 * min, text: 'I will send the pricing sheet by Friday.' },
  { id: 'l4', userId: 'u1', name: 'Riya Shah', startMs: 16 * min, text: 'Sam, can you also check the annual discount please?' },
];
const m = { lines, people, startedAt: new Date('2026-11-25T15:00:00Z') };
const now = 18 * min;

t('window: last 10 minutes', windowOf('summarise the last 10 minutes') === 10 * min);
t('window: past hour', windowOf('what happened in the past hour') === 60 * min);
t('window: a few minutes', windowOf('recap the last few minutes') === 3 * min);
t('window: none', windowOf('what about pricing') === undefined);

t('intent: action items', parseAsk('list action items so far', people).intent === 'actions');
t('intent: summary', parseAsk('Summarize the last 10 minutes', people).intent === 'summary');
t('intent: catch me up', parseAsk('catch me up', people).intent === 'summary');
t('intent: search', parseAsk('what did Sam say about pricing?', people).intent === 'search');
t('speaker: first name to person', parseAsk('what did Sam say about pricing?', people).speaker?.userId === 'u2');
t('speaker: pronoun is nobody', parseAsk('what did we say about pricing?', people).speaker === undefined);
t('search words drop the picking part', searchWords('what did Sam say about pricing in the last 10 minutes') === 'pricing', searchWords('what did Sam say about pricing in the last 10 minutes'));

const win = linesFor(lines, parseAsk('summarise the last 10 minutes', people), now);
t('window lines: only the last 10 minutes', win.map((l) => l.id).join() === 'l3,l4', win.map((l) => l.id));

const sam = rulesAnswer('what did Sam say about pricing?', m, now);
t('search: Sam on pricing, both of his lines, in order', sam.items.map((i) => i.lineId).join() === 'l1,l3', sam.items);
t('search: never Riya\'s line', !sam.items.some((i) => i.speaker === 'Riya Shah'));
const none = rulesAnswer('what about the budget for hiring', m, now);
t('search: nothing matches says so', none.items.length === 0 && /Nothing/.test(none.text), none);
const launch = rulesAnswer('launch', m, now);
t('search: plain word', launch.items.map((i) => i.lineId).join() === 'l0,l2', launch.items);

const acts = rulesAnswer('list action items so far', m, now);
t('actions: from the notes rules', acts.intent === 'actions' && acts.items.length === 2, acts.items);
t('actions: owner and due date', acts.items[0]?.owner === 'Sam Lee' && acts.items[0]?.due === '2026-11-27', acts.items[0]);
t('actions: times kept', acts.items[0]?.startMs === 14 * min);
const recentActs = rulesAnswer('action items in the last 3 minutes', m, now);
t('actions: window applies', recentActs.items.length === 1 && recentActs.items[0].lineId === 'l4', recentActs.items);

const sum = rulesAnswer('summarise the last 10 minutes', m, now);
t('summary: key lines from the window only', sum.intent === 'summary' && /^Key lines in the last 10 minutes/.test(sum.text) && !/January/.test(sum.text), sum);
t('summary: empty window says so', /Nothing was said/.test(rulesAnswer('recap the last 1 minute', m, now).text));
t('span words', spanOf({ intent: 'summary', windowMs: 60 * min }) === 'in the last hour' && spanOf({ intent: 'search' }) === 'so far');

t('may ask: host when on', mayAsk({ enabled: true, who: 'host' }, 'host', true));
t('may ask: nobody when off, host included', !mayAsk({ enabled: false, who: 'everyone' }, 'host', true));
t('may ask: guest when everyone', mayAsk({ enabled: true, who: 'everyone' }, 'guest', true));
t('may ask: guest not when host only', !mayAsk({ enabled: true, who: 'host' }, 'guest', true));
t('may ask: join-link guest never', !mayAsk({ enabled: true, who: 'everyone' }, 'guest', false));
t('may ask: producer when host only', mayAsk({ enabled: true, who: 'host' }, 'producer', true));

const cur = { enabled: true, who: 'everyone' as const };
t('settings: partial', JSON.stringify(readSettings({ who: 'host' }, cur)) === '{"enabled":true,"who":"host"}');
t('settings: junk refused', readSettings({ who: 'all', enabled: 'yes' }, cur) === null);
t('question: trimmed', readQuestion('  what   now? ') === 'what now?');
t('question: too long refused', readQuestion('x'.repeat(301)) === null && readQuestion('  ') === null && readQuestion(5) === null);

const shared = shareText({ question: 'Action items?', text: '2 action items so far.', items: acts.items });
t('share: question, answer, cited lines with time and owner', shared.startsWith('Assistant, asked: Action items?\n2 action items so far.\n- 14:00 ') && /\(Sam Lee\)/.test(shared), shared);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
