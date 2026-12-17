// Standalone check for Export for LMS (adv-scorm-lms): the rules (utils/lmsRules.ts), the SCORM manifest
// (utils/scormManifest.ts) checked by the package validator (utils/scormValidate.ts), and the launch page
// and settings file (utils/scormPlayer.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/lms-rules.check.ts
//
// Asserts: request choices and their refusals; streaming refused for every private reason and allowed
// otherwise; approval blocks both modes; the Business plan gate (only when enforced); size warning and cap;
// identifiers, file names and link tokens; SCORM 1.2 and 2004 manifests pass the validator (ADL CP rules:
// namespaces, schemaversion, default organization, identifiers, resource types, files present) and xmllint
// (well-formed); the validator catches each broken manifest it should (missing file, wrong namespace,
// scormtype case, duplicate id, '..' path, absolute URL, unknown default, DOCTYPE); hostile titles stay
// text in XML, HTML and the settings script; chapters and quiz are cleaned.

import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import {
  courseIdentifier, embedVerdict, exportVerdict, looksLikeToken, newStreamToken, packageFileName, planVerdict, readLmsOptions, sizeWarning, streamUrlOf, streamVerdict,
  tokenHashOf, cleanTitle, type PrivateReason, type ScormVersion,
} from '../lmsRules';
import { buildManifest, xmlEscape } from '../scormManifest';
import { parseXml, safeHref, validateScorm } from '../scormValidate';
import { cleanChapters, cleanQuiz, courseScript, indexHtml } from '../scormPlayer';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const throws = (fn: () => unknown): boolean => { try { fn(); return false; } catch { return true; } };

// Choices.
const d = readLmsOptions({});
t('defaults: SCORM 1.2, video inside, 90%, 365 days, no quiz', typeof d !== 'string' && d.version === 'scorm12' && d.mode === 'embedded' && d.passPercent === 90 && d.streamDays === 365 && !d.quiz);
const s = readLmsOptions({ version: 'scorm2004', mode: 'streamed', passPercent: 75, streamDays: 30, quiz: true });
t('every choice read', typeof s !== 'string' && s.version === 'scorm2004' && s.mode === 'streamed' && s.passPercent === 75 && s.streamDays === 30 && s.quiz);
for (const [name, body] of [['version', { version: 'scorm3' }], ['mode', { mode: 'cdn' }], ['percent 5', { passPercent: 5 }], ['percent 101', { passPercent: 101 }], ['percent 90.5', { passPercent: 90.5 }], ['percent text', { passPercent: 'x' }], ['days 7', { streamDays: 7 }], ['quiz string', { quiz: 'yes' }]] as const) {
  t(`refuses bad ${name}`, typeof readLmsOptions(body as Record<string, unknown>) === 'string');
}

// Privacy, plan, size.
const reasons: PrivateReason[] = ['meeting', 'rehearsal', 'paid', 'members', 'watermark', 'review'];
for (const r of reasons) {
  const v = streamVerdict([r]);
  t(`streaming refused when ${r}`, !v.ok && v.why.includes('could be copied'));
}
t('streaming allowed for a public video', streamVerdict([]).ok);
t('approval needed blocks both modes', !exportVerdict(['review']).ok && exportVerdict(['paid']).ok && exportVerdict([]).ok);
t('Business has it', planVerdict({ id: 'business', name: 'Business' }, true).ok);
const pro = planVerdict({ id: 'pro', name: 'Pro' }, true);
t('Pro is refused with the plan named', !pro.ok && pro.why.includes('Business') && pro.why.includes('Pro'));
t('nothing refused while limits are not enforced', planVerdict({ id: 'free', name: 'Free' }, false).ok);
t('no warning at 100 MB', sizeWarning(100 * 1024 * 1024) === null);
t('warning above 100 MB names the size', (sizeWarning(450 * 1024 * 1024) ?? '').includes('450 MB'));
t('cap refuses above the limit', !embedVerdict(3 * 1024 ** 3, 2 * 1024 ** 3).ok && embedVerdict(1024, 2048).ok);

// Names and tokens.
t('identifier is a valid xsd:ID', /^[A-Za-z_][A-Za-z0-9._-]*$/.test(courseIdentifier('65a1b2c3d4e5f60718293a4b')) && courseIdentifier('!!!') === 'cue-course');
t('file name is ASCII and versioned', packageFileName('Onboarding: Week 1 / Ünïcode', 'scorm12') === 'Onboarding-Week-1-Unicode-scorm12.zip' && packageFileName('???', 'scorm2004') === 'course-scorm2004.zip');
t('title is one trimmed line', cleanTitle('  a\n\tb  ') === 'a b' && cleanTitle('') === 'Course' && cleanTitle('x'.repeat(500)).length === 200);
const tok = newStreamToken();
t('token is 256 bits, only its hash kept', looksLikeToken(tok.token) && tok.hash === tokenHashOf(tok.token) && tok.hash.length === 64 && !tok.hash.includes(tok.token));
t('token shapes refused', !looksLikeToken('short') && !looksLikeToken(`${tok.token}/../x`) && !looksLikeToken({ $ne: null }));
t('stream URL on the API base', streamUrlOf('https://api.cue.test/', 'abc') === 'https://api.cue.test/api/lms/stream/abc');

// Manifests.
const FILES = ['index.html', 'course.js', 'player.js', 'player.css', 'captions.vtt', 'video.mp4'];
const HOSTILE_TITLE = 'Q&A <script>alert("x")</script> "quotes" \u0007bell';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'cue-lms-check-'));
const xmllint = (xml: string): boolean => {
  const f = path.join(tmp, 'imsmanifest.xml');
  writeFileSync(f, xml);
  try { execFileSync('xmllint', ['--noout', '--nonet', f], { stdio: 'pipe' }); return true; } catch { return false; }
};
const hasXmllint = (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'pipe' }); return true; } catch { return false; } })();
for (const version of ['scorm12', 'scorm2004'] as ScormVersion[]) {
  for (const quiz of [false, true]) {
    const xml = buildManifest({ version, identifier: courseIdentifier('abc123'), title: HOSTILE_TITLE, files: FILES, passPercent: 90, ...(quiz ? { masteryPercent: 70 } : {}) });
    const v = validateScorm(xml, version, FILES);
    t(`${version}${quiz ? ' with quiz' : ''}: passes the SCORM checks${v.ok ? '' : ` (${v.errors.join(' | ')})`}`, v.ok && v.warnings.length === 0);
    if (hasXmllint) t(`${version}${quiz ? ' with quiz' : ''}: xmllint says well-formed`, xmllint(xml));
    const title = parseXml(xml).children.find((c) => c.name === 'organizations')?.children[0]?.children.find((c) => c.name === 'title')?.text;
    t(`${version}: hostile title stays text`, title === 'Q&A <script>alert("x")</script> "quotes" bell' && !xml.includes('<script>'));
  }
}
const m12 = buildManifest({ version: 'scorm12', identifier: 'cue-x', title: 'T', files: FILES, passPercent: 90, masteryPercent: 70 });
t('1.2 writes masteryscore 70 and scormtype lower case', m12.includes('<adlcp:masteryscore>70</adlcp:masteryscore>') && m12.includes('adlcp:scormtype="sco"'));
const m04 = buildManifest({ version: 'scorm2004', identifier: 'cue-x', title: 'T', files: FILES, passPercent: 85 });
t('2004 writes completionThreshold 0.85 and scormType', m04.includes('minProgressMeasure="0.85"') && m04.includes('adlcp:scormType="sco"') && m04.includes('2004 4th Edition'));
t('a package without a launch page is refused', throws(() => buildManifest({ version: 'scorm12', identifier: 'cue-x', title: 'T', files: [], passPercent: 90 })));

const broken: Array<[string, ScormVersion, string, string[]]> = [
  ['a listed file missing from the zip', 'scorm12', m12, FILES.filter((f) => f !== 'video.mp4')],
  ['the 2004 namespace on a 1.2 package', 'scorm12', m12.replace('imscp_rootv1p1p2', 'imscp_v1p1'), FILES],
  ['scormType spelled the 2004 way in 1.2', 'scorm12', m12.replace('adlcp:scormtype', 'adlcp:scormType'), FILES],
  ['a duplicate identifier', 'scorm12', m12.replace('identifier="cue-x-item"', 'identifier="cue-x-org"'), FILES],
  ['a path that climbs out', 'scorm12', m12.replace('<file href="course.js"/>', '<file href="../course.js"/>'), FILES],
  ['an absolute URL', 'scorm2004', m04.replace('<file href="course.js"/>', '<file href="https://evil.test/x.js"/>'), FILES],
  ['a default that names no organization', 'scorm2004', m04.replace('default="cue-x-org"', 'default="nope"'), FILES],
  ['the wrong schemaversion', 'scorm2004', m04.replace('2004 4th Edition', 'CAM 1.3'), FILES],
  ['masteryscore over 100', 'scorm12', m12.replace('>70<', '>170<'), FILES],
  ['a DOCTYPE', 'scorm12', m12.replace('<manifest', '<!DOCTYPE x [<!ENTITY a "b">]>\n<manifest'), FILES],
  ['unclosed element', 'scorm12', m12.replace('</resources>', ''), FILES],
  ['an item pointing nowhere', 'scorm12', m12.replace('identifierref="cue-x-sco"', 'identifierref="cue-x-gone"'), FILES],
];
for (const [name, version, xml, files] of broken) t(`validator catches ${name}`, !validateScorm(xml, version, files).ok);
t('unlisted files are a warning', validateScorm(m12, 'scorm12', [...FILES, 'extra.txt']).warnings.length === 1);
t('safeHref', safeHref('a/b.js') && !safeHref('/a') && !safeHref('a\\b') && !safeHref('javascript:x') && !safeHref('a//b') && !safeHref(''));

// Launch page and settings.
const html = indexHtml({ title: HOSTILE_TITLE, videoSrc: 'video.mp4', captions: { file: 'captions.vtt', lang: 'en' }, quiz: true });
t('page escapes the title', !html.includes('<script>alert') && html.includes('Q&amp;A &lt;script&gt;'));
t('page loads only its own files', /script-src 'self'/.test(html) && !/media-src[^;]*https:/.test(html) && html.includes('<track kind="captions" src="captions.vtt"'));
const streamed = indexHtml({ title: 'T', videoSrc: 'https://api.cue.test/api/lms/stream/tok"en', captions: null, quiz: false });
t('streamed page allows https media and escapes the link', /media-src 'self' blob: https:/.test(streamed) && streamed.includes('tok&quot;en') && !streamed.includes('<track'));
const script = courseScript({ title: '</script><script>alert(1)</script>', version: 'scorm12', passPercent: 90, durationSec: 10, chapters: [], quiz: null });
t('settings script cannot close a script tag', !script.includes('</script>') && script.startsWith('window.CUE_COURSE = '));
const chapters = cleanChapters([{ start: 30, title: 'B' }, { start: 0, title: 'A' }, { start: 99, title: 'past the end' }, { start: -1, title: 'neg' }, { start: 5, title: '  ' }], 60);
t('chapters sorted, inside the video, titled', JSON.stringify(chapters) === JSON.stringify([{ start: 0, title: 'A' }, { start: 30, title: 'B' }]));
const quiz = cleanQuiz([
  { question: 'Q1', multi: false, options: [{ id: 'xa', label: 'A' }, { id: 'xb', label: 'B' }], correct: ['xb'] },
  { question: 'no answer', multi: false, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], correct: [] },
  { question: 'one option', multi: false, options: [{ id: 'a', label: 'A' }], correct: ['a'] },
]);
t('quiz keeps answerable questions with renumbered ids', quiz.length === 1 && quiz[0].correct[0] === 'o2' && quiz[0].options.every((o) => /^o\d+$/.test(o.id)));
t('xmlEscape drops characters XML cannot hold', xmlEscape('a\u0000b￾c') === 'abc');

rmSync(tmp, { recursive: true, force: true });
if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
process.stdout.write('\nall LMS rule checks passed\n');
