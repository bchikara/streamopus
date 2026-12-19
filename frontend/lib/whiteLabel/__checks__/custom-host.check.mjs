// Run (from frontend/): node --experimental-strip-types --no-warnings lib/whiteLabel/__checks__/custom-host.check.mjs
// The web side of custom domains (lib/whiteLabel/look.ts): which hosts are custom, which pages they serve,
// and which icons a white-labelled page may load. Mirrors backend utils/customDomainRules.ts.
const L = await import('../look.ts');
let fail = 0;
const t = (name, ok) => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name); };

const own = L.appHosts('app.cue.example, cue.example');
t('off when NEXT_PUBLIC_APP_HOSTS is empty', !L.isCustomHost('live.acme.com', L.appHosts('')));
t('custom host', L.isCustomHost('live.acme.com', own) && L.isCustomHost('Live.Acme.com:443', own));
t('own hosts are not custom', !L.isCustomHost('app.cue.example', own) && !L.isCustomHost('cue.example:443', own));
t('localhost, addresses, single labels are never custom', ['localhost:3000', '127.0.0.1', 'web', 'a.localhost', '[::1]:3000'].every((h) => !L.isCustomHost(h, own)));
for (const p of ['/register/abc', '/watch/tok', '/embed/AAAAAAAAAAAAAAAA', '/tip/x', '/members/k', '/certificate/CUE-1', '/_next/static/x.js', '/fonts/a.woff2']) t(`served: ${p}`, L.customPathServed(p));
for (const p of ['/', '/signin', '/signup', '/dashboard', '/dashboard/settings', '/api/backgrounds', '/sso/callback', '/oauth/x', '/studio/1', '/admin', '/join/t', '/made-with-cue', '/reset-password/x', '/registerx']) t(`not served: ${p}`, !L.customPathServed(p));
t('icon: only own uploads', L.safeIcon('/api/setups/assets/a.png') === '/api/setups/assets/a.png' && L.safeIcon('https://evil.example/x.png') === '' && L.safeIcon('javascript:alert(1)') === '' && L.safeIcon(3) === '');

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
