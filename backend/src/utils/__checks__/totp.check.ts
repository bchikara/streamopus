/**
 * Two-step sign-in's pure parts: TOTP against the RFC 6238 appendix B test
 * vectors (SHA-1), RFC 4226 appendix D HOTP values, Base32 round trips,
 * drift window, one use per step, recovery codes, the device label and the
 * two-step decision rules.
 *
 *   run: npx tsx src/utils/__checks__/totp.check.ts   (no database, no Redis, no network)
 */
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';

import {
  base32Decode, base32Encode, cleanCode, cleanRecoveryCode, findRecovery, hotp, matchTotp, newRecoveryCodes, newTotpSecret, otpauthUrl, recoveryHash, stepAt, totpAt,
} from '../totp';
import { deviceLabel } from '../deviceLabel';
import { challengeNeeded, failureVerdict, MAX_FAILURES } from '../twoStepRules';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

function rfcVectors(): void {
  const key = Buffer.from('12345678901234567890');
  const rfc6238: Array<[number, string]> = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [t, want] of rfc6238) check(totpAt(key, t * 1000, 8) === want, `RFC 6238 T=${t}`, totpAt(key, t * 1000, 8));
  const rfc4226 = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  rfc4226.forEach((want, i) => check(hotp(key, i) === want, `RFC 4226 counter ${i}`, hotp(key, i)));
}

function base32(): void {
  check(base32Encode(Buffer.from('foobar')) === 'MZXW6YTBOI', 'base32: RFC 4648 "foobar"', base32Encode(Buffer.from('foobar')));
  check(base32Decode('mzxw6ytboi')?.toString() === 'foobar' && base32Decode('MZXW-6YTB OI==')?.toString() === 'foobar', 'base32: case, dashes, spaces and padding ignored');
  check(base32Decode('MZXW1') === null, 'base32: a 1 is not Base32');
  const s = newTotpSecret();
  check(s.length === 32 && base32Decode(s)?.length === 20, 'secret: 20 random bytes as 32 Base32 characters', s);
  check(newTotpSecret() !== s, 'secret: every one is new');
  const url = otpauthUrl(s, 'sam@example.test');
  check(url.startsWith('otpauth://totp/Cue:sam%40example.test?') && url.includes(`secret=${s}`) && url.includes('issuer=Cue') && url.includes('period=30'), 'otpauth link', url);
}

function matching(): void {
  const s = newTotpSecret();
  const key = base32Decode(s) as Buffer;
  const now = Date.UTC(2026, 11, 10, 12, 0, 15);
  const step = stepAt(now);
  check(matchTotp(s, totpAt(key, now), now, null) === step, 'match: the current code');
  check(matchTotp(s, totpAt(key, now - 30_000), now, null) === step - 1, 'match: the step before (clock drift)');
  check(matchTotp(s, totpAt(key, now + 30_000), now, null) === step + 1, 'match: the step after');
  check(matchTotp(s, totpAt(key, now - 90_000), now, null) === null, 'match: two steps old is refused');
  check(matchTotp(s, totpAt(key, now), now, step) === null, 'replay: a code of a step already used is refused');
  check(matchTotp(s, totpAt(key, now - 30_000), now, step) === null, 'replay: an older step after a newer one is refused');
  check(matchTotp(s, totpAt(key, now + 30_000), now, step) === step + 1, 'replay: the next step still works');
  check(matchTotp(s, '12345', now, null) === null && matchTotp(s, 'abcdef', now, null) === null, 'match: not six digits is refused');
  const code = totpAt(key, now);
  check(matchTotp(s, `${code.slice(0, 3)} ${code.slice(3)}`, now, null) === step, 'match: "123 456" with a space');
  check(cleanCode(' 123456 ') === '123456' && cleanCode('1234567') === null && cleanCode(123456) === null, 'cleanCode');
}

function recovery(): void {
  const codes = newRecoveryCodes();
  check(codes.length === 10 && codes.every((c) => /^[a-z2-7]{5}-[a-z2-7]{5}$/.test(c)), 'recovery: 10 codes as xxxxx-xxxxx', codes);
  check(new Set(codes).size === 10, 'recovery: all different');
  check(cleanRecoveryCode(codes[0].toUpperCase()) === codes[0].replace('-', ''), 'recovery: typed in capitals still works');
  check(cleanRecoveryCode('12345-67890') === null && cleanRecoveryCode('abc') === null, 'recovery: wrong shape refused');
  const entries = codes.map((c) => ({ hash: recoveryHash(c), usedAt: null as Date | null }));
  check(findRecovery(entries, recoveryHash(codes[3].toUpperCase())) === 3, 'recovery: found by hash');
  entries[3].usedAt = new Date();
  check(findRecovery(entries, recoveryHash(codes[3])) === -1, 'recovery: a used code is refused');
  check(findRecovery(entries, recoveryHash('aaaaa-aaaaa')) === -1, 'recovery: an unknown code is refused');
  check(!recoveryHash(codes[0]).includes(codes[0].replace('-', '')), 'recovery: only a hash is kept');
}

function labels(): void {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  check(deviceLabel(mac) === 'Chrome on macOS', 'device: Chrome on macOS', deviceLabel(mac));
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  check(deviceLabel(iphone) === 'Safari on iPhone', 'device: Safari on iPhone', deviceLabel(iphone));
  const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  check(deviceLabel(edge) === 'Edge on Windows', 'device: Edge on Windows', deviceLabel(edge));
  const ff = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
  check(deviceLabel(ff) === 'Firefox on Linux', 'device: Firefox on Linux', deviceLabel(ff));
  check(deviceLabel(undefined) === 'Unknown browser' && deviceLabel('<script>'.repeat(50)).length <= 60, 'device: nothing or junk');
}

function rules(): void {
  const on = { enabled: true, alwaysAsk: false };
  check(challengeNeeded('password', on, false, false), 'rule: password sign-in with two-step asks');
  check(challengeNeeded('email-link', on, false, false), 'rule: the email link asks');
  check(!challengeNeeded('google', on, false, false) && !challengeNeeded('github', on, false, false), 'rule: Google/GitHub do not double-prompt');
  check(challengeNeeded('google', { enabled: true, alwaysAsk: true }, false, false), 'rule: "always ask" asks after Google');
  check(challengeNeeded('github', on, true, false), 'rule: a workspace that always asks asks after GitHub');
  check(!challengeNeeded('password', on, false, true), 'rule: a remembered device is not asked');
  check(!challengeNeeded('password', { enabled: false, alwaysAsk: true }, true, false), 'rule: two-step off never asks');
  const t = Date.UTC(2026, 11, 10);
  check(failureVerdict({ count: MAX_FAILURES - 1, since: new Date(t - 60_000) }, t).locked === false, 'lockout: under the limit');
  check(failureVerdict({ count: MAX_FAILURES, since: new Date(t - 60_000) }, t).locked === true, 'lockout: at the limit');
  check(failureVerdict({ count: MAX_FAILURES, since: new Date(t - 16 * 60_000) }, t).locked === false, 'lockout: the window passed');
  check(failureVerdict(undefined, t).locked === false, 'lockout: nothing yet');
}

rfcVectors();
base32();
matching();
recovery();
labels();
rules();
process.stdout.write(`totp: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
