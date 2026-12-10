// Run (from frontend/): node --experimental-strip-types --no-warnings lib/embed/__checks__/embed.check.mjs
// The embed's iframe code and the frame-ancestors value the middleware accepts from the API (fails closed).
const { embedSnippet } = await import('../snippet.ts');
const { safeAncestors } = await import('../frame.ts');
let fail = 0;
const t = (name, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `  ${x}`)); };

const base = { url: 'https://app.cue.test/embed/AAAAAAAAAAAAAAAA', title: 'Ep "1" <live>' };
const plain = embedSnippet({ ...base, options: { autoplay: false, chat: true, start: 0 } });
t('plain code: the address, no options', plain.includes('src="https://app.cue.test/embed/AAAAAAAAAAAAAAAA"') && plain.includes('width="960"'), plain);
t('title escaped', plain.includes('title="Ep &quot;1&quot; &lt;live&gt;"'), plain);
const all = embedSnippet({ ...base, options: { autoplay: true, chat: false, start: 90.7 } });
t('options in the address', all.includes('?autoplay=1&amp;chat=0&amp;t=90') && all.includes('width="640"'), all);
t('fullscreen and autoplay allowed', all.includes('allow="autoplay; fullscreen; picture-in-picture"') && all.includes('allowfullscreen'));

t('any site', safeAncestors('*') === '*');
t('none', safeAncestors("'none'") === "'none'");
t('listed sites kept', safeAncestors("'self' https://app.cue.test https://*.example.com") === "'self' https://app.cue.test https://*.example.com");
t('anything else fails closed', [undefined, 42, '', "https://a.com; script-src *", 'http://evil.com', 'data:', "'unsafe-inline'"].every((v) => safeAncestors(v) === "'none'"));

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
