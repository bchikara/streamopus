// Standalone check for cue cards (utils/cueCards.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/cue-cards.check.ts
//
// Asserts: text is trimmed, one line and capped; the target is 'guests' or someone present other than
// yourself; 'guests' reaches guests only; the send limit; only a recipient can mark a card seen.

import { allowCue, CUE_BURST, CUE_TEXT_MAX, CUE_WINDOW_MS, cueRecipients, maySee, normalizeCueTarget, normalizeCueText } from '../cueCards';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const HOST = 'a'.repeat(24);
const PROD = 'b'.repeat(24);
const SAM = 'c'.repeat(24);
const ANA = 'd'.repeat(24);
const OUT = 'e'.repeat(24);
const present = [
  { userId: HOST, crew: true }, { userId: PROD, crew: true },
  { userId: SAM, crew: false }, { userId: ANA, crew: false },
];

t('text is trimmed', normalizeCueText('  Wrap up in 2 min  ') === 'Wrap up in 2 min');
t('newlines become one line', normalizeCueText('Wrap\nup') === 'Wrap up');
t('control characters are dropped', normalizeCueText('Go\u0007 now') === 'Go now');
t('empty text refused', normalizeCueText('   ') === null);
t('non-string refused', normalizeCueText(42) === null);
t('long text capped', normalizeCueText('x'.repeat(200))?.length === CUE_TEXT_MAX);

const toSam = normalizeCueTarget(SAM, PROD, present);
t('a guest in the room is a target', toSam?.kind === 'user' && toSam.userId === SAM);
t('the host is a target for a producer', normalizeCueTarget(HOST, PROD, present)?.kind === 'user');
t('another producer is a target for the host', normalizeCueTarget(PROD, HOST, present)?.kind === 'user');
t('all guests is a target', normalizeCueTarget('guests', PROD, present)?.kind === 'guests');
t('yourself is refused', normalizeCueTarget(PROD, PROD, present) === null);
t('someone not in the room is refused', normalizeCueTarget(OUT, PROD, present) === null);
t('a malformed id is refused', normalizeCueTarget('sam', PROD, present) === null);
t('everyone (crew included) is not a cue target', normalizeCueTarget('all', PROD, present) === null);

t('one person gets it alone', cueRecipients({ kind: 'user', userId: SAM }, PROD, present).join() === SAM);
const guests = cueRecipients({ kind: 'guests' }, PROD, present).sort().join();
t('all guests reaches guests only, never the host or producers', guests === [SAM, ANA].sort().join());
t('all guests with no guests reaches nobody', cueRecipients({ kind: 'guests' }, HOST, present.filter((p) => p.crew)).length === 0);

let stamps: number[] = [];
let allowed = 0;
for (let i = 0; i < CUE_BURST + 2; i++) {
  const next = allowCue(stamps, 1_000 + i);
  if (next) { stamps = next; allowed++; }
}
t('a burst is capped', allowed === CUE_BURST);
t('the window frees up again', allowCue(stamps, 1_000 + CUE_WINDOW_MS + CUE_BURST) !== null);

t('the recipient may mark it seen', maySee({ to: [SAM] }, SAM));
t('someone else may not', !maySee({ to: [SAM] }, ANA));
t('an unknown card may not be seen', !maySee(null, SAM));

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
