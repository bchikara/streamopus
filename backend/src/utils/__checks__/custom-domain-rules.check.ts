// Standalone check for the custom domain and white label rules (utils/customDomainRules.ts, utils/whiteLabelRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/custom-domain-rules.check.ts
//
// Asserts: only subdomains are claimed; Cue's own hosts (app, API, pack origin, target, COOKIE_DOMAIN's
// subdomains, addresses, single-label names) are never claimable and always count as own; the Host header
// is read strictly; the CNAME must point at the target; a custom host reaches only the public pages' calls
// (no auth, no settings, no API keys); white label settings and the sender name are cleaned (no header
// injection, only own uploads as the icon).

import { claimVerdict, cnamePoints, customPathAllowed, hostOfHeader, isOwnHost, ownHostsFrom, readCustomHost } from '../customDomainRules';
import { applyWhiteLabelPatch, cleanSenderName, storedWhiteLabel, WHITE_LABEL_OFF } from '../whiteLabelRules';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const own = ownHostsFrom({
  frontendUrls: 'https://app.cue.example, https://cue.example', publicApiUrl: 'https://api.cue.example', packOrigin: 'https://cuepack-usercontent.net',
  cookieDomain: '.cue.example', target: 'domains.cue-edge.net', extra: 'status.cue-ops.net',
});

// ---- Reading
t('subdomain read', readCustomHost('https://Live.Acme.com/') === 'live.acme.com');
t('bare domain refused (no CNAME at the apex)', readCustomHost('acme.com') === null);
t('junk refused', readCustomHost('live acme.com') === null && readCustomHost('') === null && readCustomHost(42) === null);
t('Host header: port and dot dropped', hostOfHeader('Live.Acme.com:443') === 'live.acme.com' && hostOfHeader('live.acme.com.') === 'live.acme.com');
t('Host header: odd characters give nothing', hostOfHeader('live.acme.com/evil') === '' && hostOfHeader('a b') === '' && hostOfHeader(undefined) === '');

// ---- Own hosts
for (const h of ['app.cue.example', 'api.cue.example', 'cue.example', 'x.cue.example', 'cuepack-usercontent.net', 'domains.cue-edge.net', 'status.cue-ops.net', 'localhost', '127.0.0.1', 'backend', '::1']) {
  t(`own host: ${h}`, isOwnHost(h, own));
}
t('custom host is not own', !isOwnHost('live.acme.com', own));

// ---- Claiming
t('claim: a real subdomain', claimVerdict('live.acme.com', own).ok);
t('claim: never under COOKIE_DOMAIN', !claimVerdict('evil.cue.example', own).ok);
t('claim: never the target or under it', !claimVerdict('domains.cue-edge.net', own).ok && !claimVerdict('x.domains.cue-edge.net', own).ok);
t('claim: never under the API or pack origin', !claimVerdict('a.api.cue.example', own).ok && !claimVerdict('x.cuepack-usercontent.net', own).ok);
t('claim: test and local names refused', !claimVerdict('live.acme.test', own).ok && !claimVerdict('live.acme.local', own).ok && !claimVerdict('live.acme.internal', own).ok);

// ---- DNS
t('CNAME to the target proves it (case, trailing dot)', cnamePoints(['Domains.Cue-Edge.net.'], 'domains.cue-edge.net'));
t('CNAME elsewhere does not', !cnamePoints(['other.example.net'], 'domains.cue-edge.net') && !cnamePoints([], 'domains.cue-edge.net'));
t('no target: nothing proves', !cnamePoints([''], ''));

// ---- What a custom host reaches
for (const p of ['/api/webinars/public/abc', '/api/webinars/watch/tok/heartbeat', '/api/embed/AAAAAAAAAAAAAAAA', '/api/money/public/x', '/api/money/member/k', '/api/setups/assets/a.png', '/health/live']) {
  t(`allowed: ${p}`, customPathAllowed(p));
}
for (const p of ['/api/money/public/products/abc', '/api/money/public/products/abc/buy', '/api/money/public/PRODUCTS/abc', '/api/money/public/Products/abc/buy', '/api/MONEY/public/products/abc/links', '/api/money/public/products', '/api/guest-booking/public/my-show', '/api/guest-booking/manage/tok', '/api/auth/signin', '/api/auth/refresh', '/api/user/profile', '/api/workspaces/1/branding', '/api/v1/me', '/api/developer/keys', '/api/sso/start', '/api/dev/fake-dns', '/api/billing/webhook', '/admin/queues', '/api/embed/session/123', '/api/custom-domains/tls-ask', '/health/ready', '/uploads/x']) {
  t(`refused: ${p}`, !customPathAllowed(p));
}

// ---- White label
t('sender name: no header or address smuggling', cleanSenderName('Acme\r\nBcc: x@y.com <a@b>') === 'Acme Bcc: x y.com a b');
t('sender name: capped at 60', cleanSenderName('a'.repeat(90)).length === 60);
t('stored: junk becomes off', JSON.stringify(storedWhiteLabel({ on: 'yes', favicon: 'https://evil/x.png', brandId: 'nope' })) === JSON.stringify(WHITE_LABEL_OFF));
const okPatch = applyWhiteLabelPatch(WHITE_LABEL_OFF, { on: true, favicon: '/api/setups/assets/0f8fad5b-d9cb-469f-a165-70867728950e.png', senderName: 'Acme Live' });
t('patch: on, own icon, name', okPatch.ok && okPatch.value.on && okPatch.value.senderName === 'Acme Live');
t('patch: an outside icon refused', !applyWhiteLabelPatch(WHITE_LABEL_OFF, { favicon: 'https://evil.example/x.png' }).ok);
t('patch: on must be a boolean', !applyWhiteLabelPatch(WHITE_LABEL_OFF, { on: 'true' }).ok);
t('patch: bad brand id refused', !applyWhiteLabelPatch(WHITE_LABEL_OFF, { brandId: '{"$ne":null}' }).ok);

process.stdout.write(failed ? `${failed} failed\n` : 'all passed\n');
process.exit(failed ? 1 : 0);
