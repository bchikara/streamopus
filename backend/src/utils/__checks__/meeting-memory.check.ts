// Standalone check for meeting memory rules (utils/meetingMemory.ts, utils/meetingMemoryBrief.ts). Pure: nothing started.
//
//   run (from backend/):  npx tsx src/utils/__checks__/meeting-memory.check.ts
//
// Asserts: series keys ignore dates and numbers but keep shows apart; facts are the speaker's own
// words about being away, working on, preferring, never the owner's; notes become a gist, decisions
// and action items about the other people; a rebuild keeps forgotten keys forgotten and edited words,
// removes what left the meeting and leaves other families alone; hand-written notes find the people
// they name; the brief gives "last time with" per person, open items both ways, and the series.

import { factsOf, itemsFor, mergePlan, namedIn, readMemoryText, seriesKey, type MemoryItem } from '../meetingMemory';
import { briefIsEmpty, composeBrief, type BriefRow } from '../meetingMemoryBrief';

let failed = 0;
const t = (name: string, ok: boolean, got?: unknown): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${ok || got === undefined ? '' : ` -> ${JSON.stringify(got)}`}\n`);
};

const RIYA = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const SAM = 'aaaaaaaaaaaaaaaaaaaaaaa2';
const ANA = 'aaaaaaaaaaaaaaaaaaaaaaa3';
const people = [{ userId: RIYA, name: 'Riya Host' }, { userId: SAM, name: 'Sam Lee' }, { userId: ANA, name: 'Ana Ruiz' }];

// Series.
t('series: dates and numbers dropped', seriesKey('Weekly sync #12 (Nov 20)') === seriesKey('Weekly Sync 13'), [seriesKey('Weekly sync #12 (Nov 20)'), seriesKey('Weekly Sync 13')]);
t('series: shows kept apart', seriesKey('Weekly sync', 'p1') !== seriesKey('Weekly sync', 'p2'));
t('series: empty name still a key', seriesKey('12/03').endsWith('|meeting'));

// Facts by rules.
const lines = [
  { id: 'l0', userId: SAM, name: 'Sam Lee', startMs: 0, text: "So I'm out next week for the conference. Anyway, the deck." },
  { id: 'l1', userId: ANA, name: 'Ana Ruiz', startMs: 5000, text: "I'm working on the pricing page redesign." },
  { id: 'l2', userId: RIYA, name: 'Riya Host', startMs: 9000, text: "I'd prefer async updates on Slack." },
  { id: 'l3', userId: SAM, name: 'Sam Lee', startMs: 12000, text: 'The weather is nice.' },
];
const facts = factsOf(lines);
t('facts: three found', facts.length === 3, facts.map((f) => f.text));
t('facts: quoted and attributed', facts[0]?.text === 'Sam Lee said: "I\'m out next week for the conference."', facts[0]?.text);
t('facts: about the speaker only', facts[1]?.about.length === 1 && facts[1].about[0].userId === ANA);
t('facts: keyed by rules family', facts.every((f) => f.key.startsWith('r:')) && new Set(facts.map((f) => f.key)).size === 3);

// Items for one owner.
const notes = {
  summary: 'Pricing and launch.',
  decisions: [{ id: 'd-l1-0', text: 'Launch in January', lineId: 'l1', startMs: 5000 }],
  actions: [
    { id: 'a-l0-1', text: 'Send the deck', owner: 'Sam Lee', ownerUserId: SAM, due: '2026-12-04', done: false, lineId: 'l0', startMs: 0 },
    { id: 'a-l2-0', text: 'Book the venue', owner: 'Riya Host', ownerUserId: RIYA, done: true },
  ],
};
const items = itemsFor(RIYA, notes, people, facts);
t('items: gist, decision, two actions, two facts (not the owner\'s own)', items.length === 6, items.map((i) => i.key));
t('items: gist about the others', items[0].kind === 'summary' && items[0].about.map((p) => p.userId).join() === `${SAM},${ANA}`);
t('items: action keeps owner, date, tick', items.some((i) => i.key === 'a:a-l0-1' && i.ownerUserId === SAM && i.due === '2026-12-04' && i.done === false));
t('items: owner\'s own fact left out', !items.some((i) => i.kind === 'person' && i.about[0]?.userId === RIYA));
const forSam = itemsFor(SAM, notes, people, facts);
t('items: for Sam his own fact is left out and Riya\'s kept', forSam.filter((i) => i.kind === 'person').map((i) => i.about[0].userId).sort().join() === [ANA, RIYA].sort().join());

// Merge.
const stored = [
  { id: '1', key: 's', source: 'auto', forgotten: false },
  { id: '2', key: 'd:d-l1-0', source: 'auto', forgotten: true },
  { id: '3', key: 'a:a-l0-1', source: 'edited', forgotten: false },
  { id: '4', key: 'a:gone', source: 'auto', forgotten: false },
  { id: '5', key: 'x:abc', source: 'ai', forgotten: false },
  { id: '6', key: 'a:gone-edited', source: 'edited', forgotten: false },
];
const plan = mergePlan(stored, items, ['notes', 'rules']);
t('merge: forgotten decision not written back', !plan.write.some((i) => i.key === 'd:d-l1-0'));
t('merge: edited action follows only the tick', plan.status.length === 1 && plan.status[0].id === '3' && !plan.write.some((i) => i.key === 'a:a-l0-1'));
t('merge: gist and new items written', plan.write.some((i) => i.key === 's') && plan.write.some((i) => i.key === 'a:a-l2-0') && plan.write.filter((i) => i.key.startsWith('r:')).length === 2);
t('merge: item gone from the notes removed', plan.remove.includes('4'));
t('merge: AI facts left alone by a rules rebuild', !plan.remove.includes('5'));
t('merge: edited row of a gone item kept', !plan.remove.includes('6'));
const aiPlan = mergePlan(stored, [] as MemoryItem[], ['ai']);
t('merge: AI rebuild with nothing removes old AI facts only', aiPlan.remove.join() === '5', aiPlan.remove);
const dup = mergePlan([], [items[0], items[0]], ['notes']);
t('merge: a key once', dup.write.length === 1);

// Notes by hand.
const known = [{ userId: SAM, name: 'Sam Lee' }, { userId: ANA, name: 'Ana Ruiz' }, { userId: 'g', name: 'Guest' }];
t('note: names found', namedIn('Ask sam about the budget', known).map((p) => p.userId).join() === SAM);
t('note: part of a word is not a name', namedIn('Samples are due', known).length === 0);
t('note: text required and capped', typeof readMemoryText('  ') !== 'string' && typeof readMemoryText('x'.repeat(601)) !== 'string' && readMemoryText(' ok ') === 'ok');

// Brief.
const at = (d: string) => new Date(`${d}T15:00:00Z`);
const row = (r: Partial<BriefRow> & { id: string; kind: string; text: string }): BriefRow => ({ about: [{ userId: SAM, name: 'Sam Lee' }], ...r });
const rows: BriefRow[] = [
  row({ id: 'o1', kind: 'summary', text: 'Old sync', meetingId: 'M1', meetingName: 'Weekly sync', meetingAt: at('2026-11-13'), series: 'S', sessionId: 'SESS' }),
  row({ id: 'n1', kind: 'summary', text: 'Pricing and launch.', meetingId: 'M2', meetingName: 'Weekly sync', meetingAt: at('2026-11-20'), series: 'S', sessionId: 'SESS' }),
  row({ id: 'n2', kind: 'decision', text: 'Launch in January', meetingId: 'M2', meetingName: 'Weekly sync', meetingAt: at('2026-11-20'), series: 'S' }),
  row({ id: 'n3', kind: 'commitment', text: 'Send the deck', ownerUserId: SAM, owner: 'Sam Lee', done: false, meetingId: 'M2', meetingAt: at('2026-11-20'), series: 'S' }),
  row({ id: 'n4', kind: 'commitment', text: 'Book the venue', ownerUserId: RIYA, done: false, meetingId: 'M1', meetingAt: at('2026-11-13'), series: 'S' }),
  row({ id: 'n5', kind: 'commitment', text: 'Done thing', ownerUserId: SAM, done: true, meetingId: 'M1', meetingAt: at('2026-11-13') }),
  row({ id: 'n6', kind: 'person', text: 'Sam Lee said: "I\'m out next week."', meetingId: 'M2', meetingAt: at('2026-11-20') }),
  row({ id: 'live', kind: 'summary', text: 'Running now', meetingId: 'NOW', meetingAt: at('2026-11-27') }),
  { id: 'ana', kind: 'summary', text: 'Ana only', about: [{ userId: ANA, name: 'Ana Ruiz' }], meetingId: 'M9', meetingAt: at('2026-10-01') },
];
const brief = composeBrief({ ownerId: RIYA, rows, people: [{ userId: SAM, name: 'Sam' }, { userId: RIYA, name: 'Riya' }], series: 'S', sessionId: 'SESS', exceptMeetingId: 'NOW' });
const sam = brief.people[0];
t('brief: one person (not the owner, not Ana who is not here)', brief.people.length === 1 && sam.userId === SAM, brief.people.map((p) => p.userId));
t('brief: last time is the newest meeting, not the running one', sam.last?.meetingId === 'M2' && sam.last.summary === 'Pricing and launch.', sam.last);
t('brief: decision of last time', sam.last?.decisions[0]?.text === 'Launch in January');
t('brief: Sam owes the deck (open only)', sam.theyOwe.map((i) => i.id).join() === 'n3', sam.theyOwe);
t('brief: you owe the venue', sam.youOwe.map((i) => i.id).join() === 'n4', sam.youOwe);
t('brief: fact kept', sam.facts[0]?.id === 'n6');
t('brief: series last meeting and its open items', brief.series?.last.meetingId === 'M2' && brief.series.open.map((i) => i.id).sort().join() === 'n3,n4', brief.series);
const none = composeBrief({ ownerId: RIYA, rows: [], people: [{ userId: SAM, name: 'Sam' }] });
t('brief: empty without memory', briefIsEmpty(none));

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nALL PASS\n');
process.exit(failed ? 1 : 0);
