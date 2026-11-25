// Standalone check for what each role may read of a session (utils/sessionVisibility.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/session-visibility.check.ts
//
// Asserts: the host sees everything; producers see the invite list (they manage it) but never
// stream keys or join links; guests see neither; the producer link is recognised only by its own token.

import { hiddenSessionFields, isProducerLink, seesCrewEmails } from '../sessionVisibility';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

t('host sees everything', hiddenSessionFields('host').length === 0);
t('producer sees invitees', !hiddenSessionFields('producer').includes('invitees'));
t('producer never sees stream keys or links', ['streamDestinations', 'shareToken', 'producerToken'].every((f) => hiddenSessionFields('producer').includes(f)));
t('guest sees no invitees', hiddenSessionFields('guest').includes('invitees'));
t('guest never sees links', ['shareToken', 'producerToken', 'streamDestinations'].every((f) => hiddenSessionFields('guest').includes(f)));
t('crew emails: producer yes, guest no', seesCrewEmails('producer') && !seesCrewEmails('guest'));
t('producer link matches its token', isProducerLink('abc', 'abc'));
t('guest link is not the producer link', !isProducerLink('abc', 'xyz'));
t('no producer token never matches', !isProducerLink(undefined, '') && !isProducerLink('', ''));

if (failed) { process.stdout.write(`${failed} failed\n`); process.exit(1); }
