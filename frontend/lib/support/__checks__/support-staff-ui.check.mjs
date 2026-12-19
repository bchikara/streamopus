// Run: node --experimental-strip-types lib/support/__checks__/support-staff-ui.check.mjs
// Support, browser side: the recent-errors buffer offered as diagnostics (lib/support/errorBuffer.ts,
// cleaned by lib/monitoring/scrub.ts), how they show in the diagnostics list (supportContext.ts), and
// the staff inbox words: SLA chips, saved replies, audit lines (inboxFormat.ts).
const B = await import('../errorBuffer.ts');
const S = await import('../../monitoring/scrub.ts');
const C = await import('../supportContext.ts');
const F = await import('../inboxFormat.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
const clean = { text: S.scrubText, url: S.scrubUrl };
const now = new Date('2026-11-30T12:00:00Z');

// Recent errors
const e1 = B.errorEntry(new TypeError('Cannot read sam@mail.com token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk'), '/studio/abc?token=secret', now, clean);
t('error kept with its type', e1?.message.startsWith('TypeError: Cannot read'), e1?.message);
t('email and token scrubbed', !e1?.message.includes('sam@mail.com') && !e1?.message.includes('eyJ'), e1?.message);
t('page path without query', e1?.where === '/studio/abc', e1?.where);
t('nothing thrown: no entry', B.errorEntry(undefined, '/x', now, clean) === null && B.errorEntry('   ', '/x', now, clean) === null);
t('long message capped', B.errorEntry('x'.repeat(500), undefined, now, clean)?.message.length === 200);
let list = [];
for (let i = 0; i < 8; i++) list = B.remember(list, B.errorEntry(`Error ${i}`, '/', now, clean));
t('newest five kept', list.length === 5 && list[0].message === 'Error 3' && list[4].message === 'Error 7');
list = B.remember(list, B.errorEntry('Error 7', '/', new Date('2026-11-30T12:01:00Z'), clean));
t('a repeat folds into the last line', list.length === 5 && list[4].at === '2026-11-30T12:01:00.000Z');

// Shown before sending
const ctx = C.buildSupportContext({ facts: { userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' }, page: 'studio', errors: list });
t('context carries at most five errors', ctx.errors.length === 5);
const rows = C.diagnosticLines(ctx).filter((r) => r.label.startsWith('Recent error'));
t('each error is a visible line', rows.length === 5 && rows[0].value.includes('Error 3') && rows[0].value.includes('12:00 UTC'), JSON.stringify(rows[0]));
t('no errors: no lines', C.diagnosticLines(C.buildSupportContext({ facts: { userAgent: '' }, page: 'other' })).every((r) => !r.label.startsWith('Recent error')));

// Inbox words
const n = Date.parse('2026-11-30T12:00:00Z');
t('due chip', F.slaLabel('ok', '2026-11-30T15:00:00Z', n) === 'Due in 3 h');
t('overdue chip', F.slaLabel('breached', '2026-11-30T11:30:00Z', n) === 'Overdue 30 min');
t('answered: no chip', F.slaLabel('none', null, n) === null);
t('waiting label', F.waitingLabel('2026-11-29T00:00:00Z', n) === 'Waiting 36 h' && F.waitingLabel(null, n) === null, F.waitingLabel('2026-11-28T12:00:00Z', n));
t('waiting days', F.waitingLabel('2026-11-25T12:00:00Z', n) === 'Waiting 5 d');
t('saved reply: first name and links', F.fillReply('Hi {name}, see {origin}/status', 'Sam Lee', 'https://cue.example/') === 'Hi Sam, see https://cue.example/status');
t('saved reply: unknown person', F.fillReply('Hi {name}', 'Someone', 'x') === 'Hi there');
t('saved replies have unique ids and no leftover placeholders', new Set(F.SAVED_REPLIES.map((r) => r.id)).size === F.SAVED_REPLIES.length
  && F.SAVED_REPLIES.every((r) => !/\{(?!name\}|origin\})[a-z]+\}/.test(r.body)));
t('guide links point at the connect guides', F.SAVED_REPLIES.filter((r) => r.body.includes('/help/connect/')).every((r) => /\/help\/connect\/(join-phone|stream-custom)\b/.test(r.body)));
const nameOf = (id) => (id === 'a'.repeat(24) ? 'Ana' : 'someone');
t('audit: assigned', F.auditWords('assign', `assigned:${'a'.repeat(24)} (on reply)`, nameOf) === 'assigned to Ana (on reply)');
t('audit: closed / reopened', F.auditWords('status', 'closed', nameOf) === 'closed' && F.auditWords('status', 'open', nameOf) === 'reopened');
t('audit: view', F.auditWords('view', undefined, nameOf) === 'opened');

// Reply times shown to people and staff (prod-human-support)
t('duration words', F.duration(0) === 'under a minute' && F.duration(12) === '12 min' && F.duration(125) === '2 h 5 min' && F.duration(120) === '2 h' && F.duration(1620) === '27 h' && F.duration(3060) === '2 days 3 h' && F.duration(null) === null && F.duration(-5) === null);
const noon = Date.parse('2026-12-01T12:00:00');
t('expected reply today', /^by .+ today$/.test(F.expectedReply('2026-12-01T10:00:00', 4, noon) ?? ''), F.expectedReply('2026-12-01T10:00:00', 4, noon));
t('expected reply tomorrow', /^by .+ tomorrow$/.test(F.expectedReply('2026-12-01T10:00:00', 24, noon) ?? ''), F.expectedReply('2026-12-01T10:00:00', 24, noon));
t('expected reply later names the day', /^by \w+/.test(F.expectedReply('2026-12-01T10:00:00', 72, noon) ?? '') && !/today|tomorrow/.test(F.expectedReply('2026-12-01T10:00:00', 72, noon) ?? ''));
t('nothing waiting: no expected time', F.expectedReply(null, 24, noon) === null && F.expectedReply('2026-12-01T10:00:00', 0, noon) === null);

console.log(fail ? `\n${fail} failed` : '\nALL PASS');
if (fail) process.exit(1);
