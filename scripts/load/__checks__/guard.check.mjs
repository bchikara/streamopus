// run: node load/__checks__/guard.check.mjs (from scripts/)
// The safety guard: where a load script may point, and the storage bucket check.
import { checkAddress, checkTarget, inBucket } from '../lib/guard.mjs';

let pass = 0;
let fail = 0;
/** @param {string} name @param {unknown} got @param {unknown} want */
const ok = (name, got, want) => {
  if (got === want) pass++;
  else { fail++; process.stdout.write(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}\n`); }
};
/** @param {Record<string, string | undefined>} env */
const allowed = (env) => checkTarget(env).ok;
/** @param {Record<string, string | undefined>} env */
const reason = (env) => { const r = checkTarget(env); return r.ok ? '' : r.reason; };

ok('unset TARGET refused', allowed({}), false);
ok('empty TARGET refused', allowed({ TARGET: '  ' }), false);
ok('not a URL refused', allowed({ TARGET: 'staging' }), false);
ok('ftp refused', allowed({ TARGET: 'ftp://api.staging.example.net' }), false);

ok('localhost:8000 refused', allowed({ TARGET: 'https://localhost:8000' }), false);
ok('localhost:3000 refused', allowed({ TARGET: 'http://localhost:3000' }), false);
ok('127.0.0.1:8000 refused', allowed({ TARGET: 'https://127.0.0.1:8000' }), false);
ok('[::1]:8000 refused', allowed({ TARGET: 'http://[::1]:8000' }), false);
ok('0.0.0.0 refused', allowed({ TARGET: 'http://0.0.0.0:8000' }), false);
ok('refusal names the shared dev servers', reason({ TARGET: 'https://localhost:8000' }).includes('LOAD_ALLOW_LOCAL'), true);
ok('LOAD_ALLOW_LOCAL=1 allows loopback', allowed({ TARGET: 'https://localhost:8000', LOAD_ALLOW_LOCAL: '1' }), true);
ok('LOAD_ALLOW_LOCAL other than 1 does not', allowed({ TARGET: 'https://localhost:8000', LOAD_ALLOW_LOCAL: 'true' }), false);

ok('staging host allowed', allowed({ TARGET: 'https://api.staging.example.net' }), true);
ok('stage- prefix allowed', allowed({ TARGET: 'https://stage-api.example.net' }), true);
ok('load host allowed', allowed({ TARGET: 'https://load.example.net' }), true);
ok('qa2 allowed', allowed({ TARGET: 'https://qa2.example.net' }), true);
ok('plain host refused', allowed({ TARGET: 'https://api.example.net' }), false);
ok('word containing a label is not a label', allowed({ TARGET: 'https://api.latest.example.net' }), false);
ok('developer is not dev', allowed({ TARGET: 'https://developer.example.net' }), false);
ok('exact LOAD_ALLOW_HOST allowed', allowed({ TARGET: 'https://api.example.net', LOAD_ALLOW_HOST: 'other.net, api.example.net' }), true);
ok('LOAD_ALLOW_HOST must match exactly', allowed({ TARGET: 'https://api.example.net', LOAD_ALLOW_HOST: 'example.net' }), false);

ok('built-in production refused', allowed({ TARGET: 'https://streamopus.com' }), false);
ok('production subdomain refused', allowed({ TARGET: 'https://api.streamopus.com' }), false);
ok('production refused even with a staging label', allowed({ TARGET: 'https://staging.streamopus.com' }), false);
ok('production refused even when allow-listed', allowed({ TARGET: 'https://api.streamopus.com', LOAD_ALLOW_HOST: 'api.streamopus.com' }), false);
ok('LOAD_PRODUCTION_HOSTS refused', allowed({ TARGET: 'https://api.staging.mycue.net', LOAD_PRODUCTION_HOSTS: 'mycue.net' }), false);
ok('production check is case-insensitive', allowed({ TARGET: 'https://API.StreamOpus.com' }), false);
ok('production with trailing dot refused', allowed({ TARGET: 'https://streamopus.com.' }), false);
ok('lookalike is not production', allowed({ TARGET: 'https://staging.notstreamopus.com' }), true);

const t = checkTarget({ TARGET: 'https://api.staging.example.net/' });
ok('trailing slash dropped', t.ok ? t.url.href.endsWith('/') && t.url.pathname === '/' : false, true);

ok('redis URL with its protocol', checkAddress('redis://redis.staging.internal:6379', {}, { protocols: ['redis:'] }).ok, true);
ok('redis on localhost refused', checkAddress('redis://localhost:6379', {}, { protocols: ['redis:'] }).ok, false);
ok('wss LiveKit staging allowed', checkAddress('wss://lk.staging.example.net', {}, { protocols: ['wss:'] }).ok, true);
ok('http URL refused where wss expected', checkAddress('https://lk.staging.example.net', {}, { protocols: ['wss:'] }).ok, false);

ok('path-style link in bucket', inBucket('https://acc.r2.cloudflarestorage.com/cue-load/uploads/a?X=1', 'cue-load'), true);
ok('virtual-host link in bucket', inBucket('https://cue-load.s3.amazonaws.com/uploads/a', 'cue-load'), true);
ok('other bucket refused', inBucket('https://acc.r2.cloudflarestorage.com/cue-prod/uploads/a', 'cue-load'), false);
ok('prefix of a bucket name is not the bucket', inBucket('https://acc.r2.cloudflarestorage.com/cue-load-prod/a', 'cue-load'), false);
ok('empty bucket never matches', inBucket('https://acc.r2.cloudflarestorage.com/x/a', ''), false);
ok('garbage link refused', inBucket('not a url', 'cue-load'), false);

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
