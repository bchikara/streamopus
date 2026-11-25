// Standalone check for @mention parsing in review comments (utils/mentions.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/mentions.check.ts
//
// Asserts: a mention is "@" + a known name, case-insensitive, longest name first, ending at a non-letter;
// email addresses and unknown names are not mentions; each person once; positions are right; capped.

import { findMentions, MAX_MENTIONS, mentionedIds } from '../mentions';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}\n`);
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const people = [
  { id: 'u1', name: 'Sam' },
  { id: 'u2', name: 'Sam Lee' },
  { id: 'u3', name: 'Ana' },
  { id: 'u4', name: 'José' },
];

t('one mention', eq(mentionedIds('@Ana can you look?', people), ['u3']));
t('case does not matter', eq(mentionedIds('thanks @ana', people), ['u3']));
t('longest name wins', eq(mentionedIds('@Sam Lee cut this', people), ['u2']));
t('short name when the long one does not follow', eq(mentionedIds('@Sam cut this', people), ['u1']));
t('name must end there', eq(mentionedIds('@Anabelle hi', people), []));
t('punctuation ends a name', eq(mentionedIds('ok @Ana, and @Sam.', people), ['u3', 'u1']));
t('email address is not a mention', eq(mentionedIds('mail sam@Ana.com', people), []));
t('unknown name ignored', eq(mentionedIds('@Bob hello', people), []));
t('each person once', eq(mentionedIds('@Ana @ana @Ana', people), ['u3']));
t('accented name', eq(mentionedIds('@José look', people), ['u4']));
t('at the very end', eq(mentionedIds('look @Ana', people), ['u3']));
t('lone @', eq(mentionedIds('@ @ @', people), []));
t('empty names never match', eq(mentionedIds('@ hi', [{ id: 'x', name: '' }]), []));
const hits = findMentions('hi @Sam Lee!', people);
t('positions', hits.length === 1 && hits[0].start === 3 && hits[0].end === 11 && hits[0].id === 'u2');
const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `P${i}x` }));
t('capped', mentionedIds(many.map((p) => `@${p.name}`).join(' '), many).length === MAX_MENTIONS);

process.stdout.write(`${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
