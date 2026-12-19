// Run: node --experimental-strip-types lib/monitoring/__checks__/scrub.check.mjs
// What the browser may send to Sentry (lib/monitoring/scrub.ts): no emails, names, tokens, IPs or
// join-link query strings; the person by id only; session ids as a short stable hash.
const S = await import('../scrub.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const text = S.scrubText('Join for sam@x.io from 10.1.2.3 Bearer abc.def eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiIxIn0.c2lnbmF0dXJl /join?token=zzz&a=1');
t('email removed', !text.includes('sam@x.io'), text);
t('IP removed', !text.includes('10.1.2.3'), text);
t('bearer and JWT removed', !text.includes('abc.def') && !text.includes('eyJhbGci'), text);
t('token param removed, others kept', !text.includes('zzz') && text.includes('a=1'), text);
const push = S.scrubText('egress: rtmp://a.rtmp.youtube.com/live2/SENTINEL-1 rtmps://u:p@ingest.example.net:443/app/SENTINEL-2');
t('stream push addresses keep only the host', !push.includes('SENTINEL') && !push.includes('u:p@') && push.includes('rtmp://a.rtmp.youtube.com/'), push);
t('URL loses its query and fragment', S.scrubUrl('https://cue.app/studio/abc?token=1#k=2') === 'https://cue.app/studio/abc');

const e = S.scrubEvent({
  message: 'failed for sam@x.io',
  user: { id: 'u1', email: 'sam@x.io', username: 'Sam', ip_address: '1.2.3.4' },
  request: { url: 'https://cue.app/join/abc?token=t', cookies: 'c', headers: { Referer: 'x' }, query_string: 'token=t' },
  exception: { values: [{ value: 'Cannot read name of sam@x.io' }] },
  breadcrumbs: [{ message: 'fetch', data: { url: 'https://api/x?code=9', from: '/u/tok?x=1' } }],
  extra: { guestName: 'Sam', count: 3 },
  contexts: { react: { componentStack: 'at Chat' } },
});
const all = JSON.stringify(e);
t('nothing personal left in the event', !all.includes('sam@x.io') && !all.includes('Sam"') && !all.includes('1.2.3.4'), all);
t('user by id only', JSON.stringify(e.user) === '{"id":"u1"}');
t('request url without query, no cookies or headers', e.request.url === 'https://cue.app/join/abc' && !e.request.cookies && !e.request.headers && !e.request.query_string);
t('breadcrumb urls lose their query', e.breadcrumbs[0].data.url === 'https://api/x' && e.breadcrumbs[0].data.from === '/u/tok');
t('guestName dropped, count kept', e.extra.guestName === S.REDACTED && e.extra.count === 3);
t('component stack kept', e.contexts.react.componentStack === 'at Chat');
t('session hash stable and short', S.hashTag('65f0abc') === S.hashTag('65f0abc') && /^[0-9a-f]{12}$/.test(S.hashTag('65f0abc')));
t('different sessions, different hashes', S.hashTag('65f0abc') !== S.hashTag('65f0abd'));

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
