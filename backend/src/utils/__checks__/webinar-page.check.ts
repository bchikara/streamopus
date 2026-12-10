// Standalone check for the branded webinar pages and custom forms (tracker web-branded-pages-crm):
// utils/webinarFields.ts (field types, limits, server-side answer checks), utils/webinarPageRules.ts
// (slug, cover, speakers, agenda, thank-you redirect) and utils/crmRules.ts (mapping, status, contact,
// fingerprint, retry waits).
//
//   run (from backend/):  npx tsx src/utils/__checks__/webinar-page.check.ts
//
// Needs nothing running.

import { sanitizeFields, validateAnswers, normalPhone, MAX_FIELDS, ANSWERS_TOTAL_MAX, type WebinarField } from '../webinarFields';
import { coverVideoUrl, readSlug, safeRedirect, sanitizePage, isSlugShaped, PAGE_DEFAULTS } from '../webinarPageRules';
import { contactHash, contactOf, crmOf, CRM_DEFAULTS, retryWait, sanitizeCrm, splitName, statusOf, wanted } from '../crmRules';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

function fields(): void {
  const f = sanitizeFields([
    { id: 'company', label: 'Company', type: 'text', required: true },
    { id: 'about', label: 'Tell us more', type: 'long' },
    { id: 'size', label: 'Team size', type: 'choice', options: ['1-10', '11-50'], required: true },
    { id: 'topics', label: 'Topics', type: 'multi', options: ['Video', 'Audio;Podcast', 'Video'] },
    { id: 'phone', label: 'Phone', type: 'phone' },
    { id: 'optin', label: 'Send me product news from Acme.', type: 'consent' },
    { id: 'email', label: 'Sneaky', type: 'text' },
    { label: 'Mystery', type: '<script>' },
  ]) as WebinarField[];
  check(Array.isArray(f) && f.length === 8, 'fields: eight kept', f);
  check(f[3].options.join('|') === 'Video|Audio,Podcast', 'multi: options deduped and "; " cannot appear in one', f[3].options);
  check(f[6].id !== 'email' && f[7].type === 'text', 'reserved ids renamed, unknown types become short text', [f[6].id, f[7].type]);
  check(f.map((x) => x.id).slice(0, 3).join() === 'company,about,size', 'the host\'s order is kept');
  check(sanitizeFields(Array.from({ length: MAX_FIELDS + 1 }, (_, i) => ({ label: `Q${i}` }))) === `Add up to ${MAX_FIELDS} questions.`, 'field count limit');
  check(typeof sanitizeFields([{ label: 'Pick', type: 'choice', options: ['one'] }]) === 'string', 'dropdown needs two options');
  check(typeof sanitizeFields([{ label: '', type: 'consent' }]) === 'string', 'consent needs its words');

  const ok = validateAnswers(f, { company: 'Acme', size: '1-10', topics: ['Video'], phone: '+1 (555) 010-0199', optin: true, about: 'line one\nline two', __proto__: 'x' });
  check(ok.ok && ok.answers.find((a) => a.fieldId === 'about')?.value === 'line one\nline two', 'long text keeps line breaks', ok);
  check(ok.ok && ok.answers.find((a) => a.fieldId === 'topics')?.value === 'Video' && ok.answers.find((a) => a.fieldId === 'optin')?.value === 'Yes', 'checkboxes and consent stored');
  const missing = validateAnswers(f, { size: '1-10' });
  check(!missing.ok && missing.fieldId === 'company', 'a required short answer is refused when empty');
  const badChoice = validateAnswers(f, { company: 'Acme', size: '9000' });
  check(!badChoice.ok && badChoice.fieldId === 'size', 'a dropdown answer must be one of the options');
  const badMulti = validateAnswers(f, { company: 'Acme', size: '1-10', topics: ['Video', 'Hacking'] });
  check(!badMulti.ok && badMulti.fieldId === 'topics', 'a checkbox answer must be one of the options');
  const badPhone = validateAnswers(f, { company: 'Acme', size: '1-10', phone: 'call me maybe' });
  check(!badPhone.ok && badPhone.fieldId === 'phone', 'phone must look like a number');
  check(normalPhone('12345') === null && normalPhone('+44 20 7946 0958') === '+44 20 7946 0958', 'phone digits 6..15');
  const objectAnswer = validateAnswers(f, { company: { $gt: '' }, size: '1-10' });
  check(!objectAnswer.ok && objectAnswer.fieldId === 'company', 'an object where text belongs is refused (no operator injection)');
  const longs = sanitizeFields(Array.from({ length: 6 }, (_, i) => ({ id: `l${i}`, label: `L${i}`, type: 'long' }))) as WebinarField[];
  const tooMuch = validateAnswers(longs, Object.fromEntries(longs.map((l) => [l.id, 'x'.repeat(1999)])));
  check(!tooMuch.ok && /altogether/.test(tooMuch.error) && 6 * 1999 > ANSWERS_TOTAL_MAX, 'all answers together are capped');
  const consentReq = sanitizeFields([{ id: 'c', label: 'I agree to the terms of the summit.', type: 'consent', required: true }]) as WebinarField[];
  check(!validateAnswers(consentReq, {}).ok && validateAnswers(consentReq, { c: true }).ok, 'a required consent box must be ticked');
}

function page(): void {
  check(readSlug('Spring-Launch-2027').ok && (readSlug('Spring-Launch-2027') as { slug: string }).slug === 'spring-launch-2027', 'slug lower-cased');
  check(!readSlug('a--b').ok && !readSlug('-ab').ok && !readSlug('ab').ok && !readSlug('dashboard').ok && !readSlug('my page').ok && !readSlug('../x').ok, 'bad slugs refused');
  check(readSlug('').ok && (readSlug('') as { slug: null }).slug === null, 'empty clears the slug');
  check(isSlugShaped('launch') && !isSlugShaped('Launch_1'), 'slug shape');
  check(coverVideoUrl('https://youtu.be/dQw4w9WgXcQ') === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'YouTube cover becomes a nocookie embed');
  check(coverVideoUrl('https://vimeo.com/76979871') === 'https://player.vimeo.com/video/76979871?dnt=1', 'Vimeo cover');
  check(coverVideoUrl('https://evil.example/video.mp4') === '' && coverVideoUrl('javascript:alert(1)') === '', 'any other video address refused');
  check(safeRedirect('https://acme.com/thanks?x=1') === 'https://acme.com/thanks?x=1', 'https redirect kept');
  check(['javascript:alert(1)', 'http://acme.com', 'https://user:pw@acme.com', 'https://localhost/x', '//acme.com', 'data:text/html,hi'].every((u) => safeRedirect(u) === ''), 'unsafe redirects refused');
  const p = sanitizePage({
    theme: 'brand', cover: { kind: 'image', url: '/api/setups/assets/0f8e1b9a-1234-4cde-9abc-1234567890ab.png' },
    speakers: [{ name: 'Sam Lee', title: 'CEO', bio: 'Builds things.\n\n\n\nMore.', photo: '' }], agenda: [{ at: '10:00', title: 'Welcome' }],
    thankYou: { message: 'See you there!', redirectUrl: 'https://acme.com/next' },
  }, null);
  check(typeof p !== 'string' && p.theme === 'brand' && p.speakers[0].bio === 'Builds things.\n\nMore.' && p.thankYou.redirectUrl === 'https://acme.com/next', 'page design kept', p);
  check(sanitizePage({ cover: { kind: 'image', url: 'https://evil.example/a.png' } }, null) === 'Upload the cover picture as a PNG, JPEG or WebP.', 'outside images refused');
  check(typeof sanitizePage({ speakers: [{ name: 'A', photo: '/etc/passwd' }] }, null) === 'string', 'speaker photo must be an own upload');
  check(typeof sanitizePage({ thankYou: { redirectUrl: 'javascript:alert(1)' } }, null) === 'string', 'a bad redirect is an error, not silently dropped');
  const kept = sanitizePage({ agenda: [] }, typeof p === 'string' ? PAGE_DEFAULTS : p);
  check(typeof kept !== 'string' && kept.theme === 'brand' && kept.agenda.length === 0 && kept.speakers.length === 1, 'a patch merges over the saved design');
}

function crm(): void {
  const f = sanitizeFields([{ id: 'company', label: 'Company', type: 'text' }, { id: 'news', label: 'Yes, newsletter', type: 'consent' }]) as WebinarField[];
  const s = sanitizeCrm({ vendor: 'hubspot', mapping: { company: 'company', ghost: 'jobtitle' }, sync: { noShows: false }, webhook: true }, CRM_DEFAULTS, f);
  check(typeof s !== 'string' && s.mapping.company === 'company' && !('ghost' in s.mapping) && !s.sync.noShows && s.webhook, 'mapping kept for real questions only', s);
  check(typeof sanitizeCrm({ vendor: 'hubspot', mapping: { company: 'Company' } }, CRM_DEFAULTS, f) === 'string', 'a field the vendor lacks is refused');
  check(typeof sanitizeCrm({ vendor: 'zoho' }, CRM_DEFAULTS, f) === 'string', 'unknown vendor refused');
  check(statusOf({ liveSec: 0, replaySec: 0, joined: false, showOver: false }) === 'registered'
    && statusOf({ liveSec: 600, replaySec: 0, joined: true, showOver: true }) === 'attended'
    && statusOf({ liveSec: 0, replaySec: 60, joined: false, showOver: true }) === 'replay'
    && statusOf({ liveSec: 0, replaySec: 0, joined: false, showOver: true }) === 'no-show', 'contact status');
  check(!wanted({ ...CRM_DEFAULTS.sync, noShows: false }, 'no-show') && wanted(CRM_DEFAULTS.sync, 'attended'), 'sync choices');
  check(splitName('Ana Maria Ruiz').first === 'Ana Maria' && splitName('Cher').last === '', 'name split');
  const facts = { email: 'a@example.test', name: 'Ana Ruiz', answers: [{ fieldId: 'company', label: 'Company', value: 'Acme' }, { fieldId: 'news', label: 'Yes', value: 'Yes' }], liveSec: 1260, replaySec: 0, joined: true, showOver: true };
  const c = contactOf(facts, crmOf(typeof s === 'string' ? null : s), { id: 'w1', title: 'Launch' }, f);
  check(c.fields.company === 'Acme' && c.liveMinutes === 21 && c.status === 'attended' && c.optIn, 'contact built from answers', c);
  check(!contactOf({ ...facts, answers: facts.answers.slice(0, 1) }, crmOf(null), { id: 'w1', title: 'Launch' }, f).optIn, 'no consent answer = no marketing opt-in');
  check(contactHash('hubspot', c) === contactHash('hubspot', { ...c }) && contactHash('hubspot', c) !== contactHash('hubspot', { ...c, liveMinutes: 22 }), 'fingerprint follows the facts');
  check(retryWait(1) === 60_000 && retryWait(9) === 21_600_000 && retryWait(2, 0.001) === 300, 'retry waits');
}

fields();
page();
crm();
process.stdout.write(`webinar-page: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
