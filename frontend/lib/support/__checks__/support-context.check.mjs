// Run: node --experimental-strip-types lib/support/__checks__/support-context.check.mjs
// What support chat attaches and shows (lib/support/supportContext.ts).
import { buildSupportContext, diagnosticLines, isReplyableEmail, parseUserAgent } from '../supportContext.ts';
let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name);
};

const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

t('mac chrome', parseUserAgent(MAC_CHROME), { browser: 'Chrome 131', os: 'macOS', device: 'desktop' });
t('mac safari', parseUserAgent(MAC_SAFARI), { browser: 'Safari 18', os: 'macOS', device: 'desktop' });
t('ipad posing as a mac', parseUserAgent(MAC_SAFARI, 5), { browser: 'Safari 18', os: 'iPadOS', device: 'tablet' });
t('iphone', parseUserAgent(IPHONE), { browser: 'Safari 18', os: 'iOS', device: 'phone' });
t('windows edge (not chrome)', parseUserAgent(WIN_EDGE), { browser: 'Edge 131', os: 'Windows', device: 'desktop' });
t('android phone', parseUserAgent(ANDROID), { browser: 'Chrome 131', os: 'Android 14', device: 'phone' });
t('linux firefox', parseUserAgent(FIREFOX), { browser: 'Firefox 133', os: 'Linux', device: 'desktop' });
t('unknown', parseUserAgent(''), { browser: 'Unknown browser', os: 'Unknown system', device: 'desktop' });

const ctx = buildSupportContext({
  facts: { userAgent: MAC_CHROME, screen: { width: 1440, height: 900 }, language: 'en-US', online: true },
  page: 'green-room', sessionId: 'abc', role: 'guest',
  checks: { camera: true, micHeard: false, headphones: null, uplinkMbps: 12.34, permission: 'granted', extra: undefined },
});
t('context fields', ctx, {
  page: 'green-room', sessionId: 'abc', role: 'guest', browser: 'Chrome 131', os: 'macOS', device: 'desktop',
  screen: '1440x900', language: 'en-US', online: true,
  checks: { camera: true, micHeard: false, headphones: null, uplinkMbps: 12.34, permission: 'granted' },
});
t('no role, no session, no checks: left out', buildSupportContext({ facts: { userAgent: MAC_CHROME }, page: 'studio', role: null, checks: {} }),
  { page: 'studio', browser: 'Chrome 131', os: 'macOS', device: 'desktop' });

t('lines shown match what is sent', diagnosticLines(ctx).map((r) => `${r.label}: ${r.value}`), [
  'Page: Green room', 'Role: guest', 'Session: abc', 'Browser: Chrome 131', 'System: macOS', 'Device: desktop', 'Screen: 1440x900',
  'Language: en-US', 'Online: yes', 'Camera working: yes', 'Mic heard sound: no', 'Headphones: not checked', 'Upload speed: 12.3 Mbps',
  'Camera/mic permission: granted',
]);

t('real email', isReplyableEmail('ana@mail.com'), true);
t('guest identity', isReplyableEmail('g-1@guest.cue.invalid'), false);
t('test domain', isReplyableEmail('a@b.test'), false);
t('empty', isReplyableEmail(''), false);
process.exit(fail ? 1 : 0);
