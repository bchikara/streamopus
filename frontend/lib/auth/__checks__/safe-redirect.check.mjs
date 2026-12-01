// Run (from frontend/): node --experimental-strip-types lib/auth/__checks__/safe-redirect.check.mjs
// After sign-in only same-site paths are followed; everything that could leave the site falls back to /dashboard.
const { safeRedirect } = await import('../safeRedirect.ts');
let fail = 0;
const t = (name, got, want) => { const ok = got === want; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : `  got ${got}, want ${want}`)); };

t('a studio path is kept', safeRedirect('/studio/abc'), '/studio/abc');
t('query and hash are kept', safeRedirect('/join/tok?x=1#y'), '/join/tok?x=1#y');
t('team invite path is kept', safeRedirect('/team-invite/abcdef'), '/team-invite/abcdef');
t('missing -> dashboard', safeRedirect(null), '/dashboard');
t('empty -> dashboard', safeRedirect(''), '/dashboard');
t('custom fallback', safeRedirect(null, '/x'), '/x');
t('absolute https refused', safeRedirect('https://evil.example/'), '/dashboard');
t('scheme-less host refused', safeRedirect('evil.example'), '/dashboard');
t('javascript: refused', safeRedirect('javascript:alert(1)'), '/dashboard');
t('protocol-relative refused', safeRedirect('//evil.example'), '/dashboard');
t('backslash refused', safeRedirect('/\\evil.example'), '/dashboard');
t('backslash-backslash refused', safeRedirect('\\\\evil.example'), '/dashboard');
t('tab trick refused', safeRedirect('/\t/evil.example'), '/dashboard');
t('newline trick refused', safeRedirect('/\n/evil.example'), '/dashboard');
t('encoded tab trick refused', safeRedirect('/%09/evil.example'), '/dashboard');
t('encoded backslash refused', safeRedirect('/%5Cevil.example'), '/dashboard');
t('encoded space in a query is kept', safeRedirect('/x?q=a%20b'), '/x?q=a%20b');
t('space refused', safeRedirect('/ /evil.example'), '/dashboard');
t('encoded slashes stay a path', safeRedirect('/%2F%2Fevil.example'), '/%2F%2Fevil.example');
t('dot segments cannot climb out', safeRedirect('/../..//evil.example'), '/dashboard');
t('back to sign-in refused', safeRedirect('/signin?redirect=/x'), '/dashboard');
t('back to signup refused', safeRedirect('/signup'), '/dashboard');
t('very long refused', safeRedirect('/' + 'a'.repeat(3000)), '/dashboard');
t('non-string refused', safeRedirect(42), '/dashboard');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
