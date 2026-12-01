/**
 * Audio enhance providers (services/aiProviders/enhancers.ts, config.ts), with no network.
 *   run: npx tsx src/services/aiProviders/__checks__/ai-enhance.check.ts
 *
 * Asserts: local (ffmpeg here) is the default and needs no key, also in
 * production; auphonic without AUPHONIC_API_KEY is not set up and names the
 * key; with it the registry hands out a hosted enhancer. The Auphonic adapter
 * creates a production with the target loudness, uploads the file, starts it,
 * polls until done, downloads the FLAC, and always deletes the production on
 * their side, also when it fails; a failed production is a ProviderError with
 * their message; the key never reaches info().
 */
import { resolveAiChoices } from '../config';
import { auphonicEnhancer, auphonicProduction } from '../enhancers';
import { buildRegistry, requireProvider } from '../registry';
import { NotSetUpError, ProviderError, type Enhancer } from '../types';
import { done, json, ok, rejects, settings, stubFetch, type Call } from './stub';

function choices(): void {
  const dev = resolveAiChoices(settings());
  ok('default enhance = local, ready', dev.enhance.id === 'local' && dev.enhance.ready);
  const prod = resolveAiChoices(settings({ NODE_ENV: 'production' }));
  ok('local enhance is allowed in production (ffmpeg and the RNNoise model, no licence block)', prod.enhance.ready && !prod.warnings.some((w) => w.startsWith('enhance')));
  const noKey = resolveAiChoices(settings({ ENHANCE_PROVIDER: 'auphonic' }));
  ok('auphonic without a key is not set up and names the key', !noKey.enhance.ready && noKey.enhance.reason === 'no-key' && noKey.warnings.some((w) => w.includes('AUPHONIC_API_KEY')));
  const unknown = resolveAiChoices(settings({ ENHANCE_PROVIDER: 'dolby' }));
  ok('an unknown enhancer is not set up', !unknown.enhance.ready && unknown.enhance.reason === 'unknown-provider');
  const r = buildRegistry(settings({ ENHANCE_PROVIDER: 'auphonic' }));
  let thrown: unknown = null;
  try { requireProvider(r, 'enhance', r.enhancer); } catch (e) { thrown = e; }
  ok('a missing enhancer throws NotSetUpError', thrown instanceof NotSetUpError);
  const keyed = buildRegistry(settings({ ENHANCE_PROVIDER: 'auphonic', AUPHONIC_API_KEY: 'secret-key' }));
  ok('with the key the registry has a hosted enhancer', keyed.enhancer?.id === 'auphonic' && keyed.enhancer.hosted === true);
  ok('info lists enhance without the key', JSON.stringify(keyed.info()).includes('"kind":"enhance"') && !JSON.stringify(keyed.info()).includes('secret-key'));
  const local = buildRegistry(settings()).enhancer;
  ok('local enhancer is in-process (not hosted)', local?.id === 'local' && local.hosted === false);
}

const fakeDeps = (fetch: ReturnType<typeof stubFetch>['fetch'], saved: string[]) => ({
  fetch, sleep: async () => undefined, openBlob: async () => new Blob([new Uint8Array([1, 2, 3])]),
  saveBody: async (_res: Response, out: string) => { saved.push(out); },
});
const request = (over: Partial<{ targetLufs: number }> = {}) => ({ file: '/tmp/take.flac', targetLufs: over.targetLufs ?? -16, truePeakDb: -1, outPath: '/tmp/out.flac', signal: new AbortController().signal });
const hosted = (e: Enhancer) => { if (!e.hosted) throw new Error('not hosted'); return e; };

async function happyPath(): Promise<void> {
  const saved: string[] = [];
  const s = stubFetch([
    json({ status_code: 200, data: { uuid: 'p1' } }),
    json({ status_code: 200 }),
    json({ status_code: 200 }),
    json({ data: { status: 4, status_string: 'Audio Processing' } }),
    json({ data: { status: 3, output_files: [{ format: 'flac', download_url: 'https://auphonic.com/api/download/p1/take.flac' }] } }),
    new Response(new Uint8Array([9, 9]), { status: 200 }),
    json({ status_code: 200 }),
  ]);
  await hosted(auphonicEnhancer('k1', fakeDeps(s.fetch, saved), 'https://auphonic.test/api')).enhanceFile(request({ targetLufs: -14 }));
  const urls = s.calls.map((c: Call) => `${c.method} ${c.url}`);
  ok('create, upload, start, poll twice, download, delete', JSON.stringify(urls) === JSON.stringify([
    'POST https://auphonic.test/api/productions.json', 'POST https://auphonic.test/api/production/p1/upload.json', 'POST https://auphonic.test/api/production/p1/start.json',
    'GET https://auphonic.test/api/production/p1.json', 'GET https://auphonic.test/api/production/p1.json', 'GET https://auphonic.com/api/download/p1/take.flac', 'DELETE https://auphonic.test/api/production/p1.json',
  ]), urls);
  const body = JSON.parse(String(s.calls[0].body)) as { algorithms: Record<string, unknown>; output_files: Array<{ format: string }> };
  ok('the production asks for the target loudness, -1 dBTP, denoise and leveler, one FLAC', body.algorithms.loudnesstarget === -14 && body.algorithms.maxpeak === -1 && body.algorithms.denoise === true && body.algorithms.leveler === true && body.output_files[0].format === 'flac');
  ok('every call carries the bearer key', s.calls.every((c) => c.headers.authorization === 'Bearer k1'));
  ok('the upload is multipart with input_file', s.calls[1].body instanceof FormData && (s.calls[1].body as FormData).has('input_file'));
  ok('the download is written to the out path', saved[0] === '/tmp/out.flac');
  ok('production body is the same function the adapter uses', JSON.stringify(auphonicProduction(-16, -1)).includes('"loudnesstarget":-16'));
}

async function failedProduction(): Promise<void> {
  const s = stubFetch([
    json({ data: { uuid: 'p2' } }), json({}), json({}),
    json({ data: { status: 2, status_string: 'Error', error_message: 'Input file is silent' } }),
    json({}),
  ]);
  const err = await rejects(hosted(auphonicEnhancer('k', fakeDeps(s.fetch, []), 'https://auphonic.test/api')).enhanceFile(request()));
  ok('a failed production is a ProviderError with their message', err instanceof ProviderError && /silent/.test(err.message), err?.message);
  ok('the production is deleted after a failure too', s.calls[s.calls.length - 1].method === 'DELETE');
}

async function refusedUpload(): Promise<void> {
  const s = stubFetch([json({ data: { uuid: 'p3' } }), json({ error_message: 'quota' }, 403), json({})]);
  const err = await rejects(hosted(auphonicEnhancer('k', fakeDeps(s.fetch, []), 'https://auphonic.test/api')).enhanceFile(request()));
  ok('a refused upload stops with the status', err instanceof ProviderError && err.status === 403);
  ok('and still deletes the production', s.calls[2].method === 'DELETE' && s.calls[2].url.endsWith('/production/p3.json'));
}

async function run(): Promise<void> {
  choices();
  await happyPath();
  await failedProduction();
  await refusedUpload();
}

run().then(done, (e: unknown) => { ok(`threw: ${(e as Error).message}`, false); done(); });
