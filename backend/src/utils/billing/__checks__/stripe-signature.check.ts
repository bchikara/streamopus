/**
 * Stripe webhook signatures (utils/billing/stripeSignature.ts), Stripe's
 * documented scheme and its test header format `t=<ts>,v1=<hex>`. The fixed
 * vector below was computed independently (openssl dgst -sha256 -hmac) so
 * the check does not only compare the code with itself. Pure.
 *
 *   run: npx tsx src/utils/billing/__checks__/stripe-signature.check.ts
 */
import { computeSignature, parseSignatureHeader, signedHeader, verifyStripeSignature } from '../stripeSignature';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const secret = 'whsec_test_secret';
const payload = '{\n  "id": "evt_test_webhook",\n  "object": "event"\n}';
const ts = 1700000000;
const nowMs = ts * 1000;

// Fixed vector: printf '1700000000.{payload}' | openssl dgst -sha256 -hmac whsec_test_secret
const VECTOR = '4f1cd7feda9826e746b7d482c4badebb657398df1099e1046364f6196a230150';
const computed = computeSignature(payload, secret, ts);
check(/^[0-9a-f]{64}$/.test(computed), 'signature is 64 hex characters');
check(computed === VECTOR, 'matches the independently computed vector', computed);

// The header Stripe's libraries build for tests.
const header = signedHeader(payload, secret, ts);
check(header === `t=${ts},v1=${computed}`, 'test header format', header);
check(verifyStripeSignature(payload, header, secret, nowMs).ok, 'a genuine header passes');
check(verifyStripeSignature(Buffer.from(payload), header, secret, nowMs).ok, 'a raw Buffer body passes');

// Header parsing: several v1 (secret roll), v0 and unknown schemes ignored, spaces tolerated.
const parsed = parseSignatureHeader(`t=${ts}, v1=abc123,v0=dead,v1=${computed},x=1`);
check(parsed.timestamp === ts && parsed.v1.length === 2, 'parses t and every v1', parsed);
check(verifyStripeSignature(payload, `t=${ts},v1=${'0'.repeat(64)},v1=${computed}`, secret, nowMs).ok, 'any matching v1 passes (rolled secret)');
check(verifyStripeSignature(payload, `t=${ts},v1=${computed.toUpperCase()}`, secret, nowMs).ok, 'hex case does not matter');

// Refusals.
const reason = (r: ReturnType<typeof verifyStripeSignature>) => (r.ok ? 'ok' : r.reason);
check(reason(verifyStripeSignature(payload, undefined, secret, nowMs)) === 'no-header', 'missing header');
check(reason(verifyStripeSignature(payload, header, '', nowMs)) === 'no-secret', 'no secret configured');
check(reason(verifyStripeSignature(payload, `v1=${computed}`, secret, nowMs)) === 'malformed', 'no timestamp');
check(reason(verifyStripeSignature(payload, `t=${ts},v0=${computed}`, secret, nowMs)) === 'no-v1', 'only v0 is not enough');
check(reason(verifyStripeSignature(`${payload} `, header, secret, nowMs)) === 'mismatch', 'a changed body fails');
check(reason(verifyStripeSignature(payload, header, 'whsec_other', nowMs)) === 'mismatch', 'the wrong secret fails');
check(reason(verifyStripeSignature(payload, `t=${ts + 1},v1=${computed}`, secret, nowMs)) === 'mismatch', 'a moved timestamp fails');
check(reason(verifyStripeSignature(payload, `t=${ts},v1=${computed.slice(0, 63)}`, secret, nowMs)) === 'mismatch', 'a short signature fails');

// Replay window: 300 s by default, either side.
check(verifyStripeSignature(payload, header, secret, nowMs + 299_000).ok, 'inside the tolerance');
check(reason(verifyStripeSignature(payload, header, secret, nowMs + 301_000)) === 'too-old', 'past the tolerance is a replay');
check(reason(verifyStripeSignature(payload, header, secret, nowMs - 301_000)) === 'too-old', 'far in the future fails too');
check(verifyStripeSignature(payload, header, secret, nowMs + 10_000_000, 0).ok, 'tolerance 0 turns the window off');

process.stdout.write(`stripe-signature: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
