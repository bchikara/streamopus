/**
 * AI avatar provider (services/aiProviders/avatars.ts, config.ts) and its
 * pure rules (utils/avatarRules.ts), with no network.
 *   run: npx tsx src/services/aiProviders/__checks__/ai-avatar.check.ts
 *
 * Asserts: avatars are off by default (no warning, not ready, no provider),
 * tavus without TAVUS_API_KEY is not set up and names the key, an unknown id
 * is not set up, and there is no local or fake avatar provider to pick. The
 * Tavus adapter sends the key as x-api-key, trains from the clip link, reads
 * training and render states (progress "45/100"), lists stock replicas,
 * renders from a script or from Cue's voice audio (never both), refuses a
 * non-https download, treats a 404 delete as done and any other refusal as a
 * ProviderError, and hard-deletes. The rules: consent must be agreed, current
 * and signed; the request shape; minutes estimated from words; the plan gate.
 */
import { resolveAiChoices } from '../config';
import { tavusAvatars } from '../avatars';
import { buildRegistry, requireProvider } from '../registry';
import { NotSetUpError, ProviderError } from '../types';
import {
  CONSENT_VERSION, consentText, estimateMinutes, outputMetadata, parseConsent, parseVideoRequest, planRefusal, spokenConsentLine,
} from '../../../utils/avatarRules';
import { done, json, ok, rejects, settings, stubFetch } from './stub';

const BASE = 'https://tavus.test/v2';

function choices(): void {
  const off = resolveAiChoices(settings());
  ok('avatars are off by default, quietly', off.avatar.id === null && !off.avatar.ready && !off.warnings.some((w) => w.startsWith('avatar')));
  const noKey = resolveAiChoices(settings({ AVATAR_PROVIDER: 'tavus' }));
  ok('tavus without a key is not set up and names the key', !noKey.avatar.ready && noKey.avatar.reason === 'no-key' && noKey.warnings.some((w) => w.includes('TAVUS_API_KEY')));
  for (const fake of ['local', 'local-dev', 'stub', 'fake']) {
    const c = resolveAiChoices(settings({ AVATAR_PROVIDER: fake, TAVUS_API_KEY: 'k' }));
    ok(`"${fake}" is not an avatar provider (never faked)`, !c.avatar.ready && c.avatar.reason === 'unknown-provider');
  }
  const r = buildRegistry(settings({ AVATAR_PROVIDER: 'tavus' }));
  let thrown: unknown = null;
  try { requireProvider(r, 'avatar', r.avatar); } catch (e) { thrown = e; }
  ok('a missing avatar provider throws NotSetUpError', thrown instanceof NotSetUpError && thrown.kind === 'avatar');
  const keyed = buildRegistry(settings({ AVATAR_PROVIDER: 'tavus', TAVUS_API_KEY: 'secret-tavus' }));
  ok('with the key the registry has Tavus', keyed.avatar?.id === 'tavus' && keyed.avatar.ownVoices);
  const info = JSON.stringify(keyed.info());
  ok('info lists avatar without the key', info.includes('"kind":"avatar"') && !info.includes('secret-tavus'));
  const prod = resolveAiChoices(settings({ NODE_ENV: 'production', AVATAR_PROVIDER: 'tavus', TAVUS_API_KEY: 'k' }));
  ok('tavus is allowed in production', prod.avatar.ready);
}

const save = (saved: string[]) => async (_res: Response, out: string) => { saved.push(out); };

async function training(): Promise<void> {
  const s = stubFetch([
    json({ replica_id: 'r1', status: 'started' }),
    json({ replica_id: 'r1', status: 'started', training_progress: '45/100' }),
    json({ replica_id: 'r1', status: 'completed' }),
    json({ replica_id: 'r2', status: 'error', error_message: 'No consent statement found' }),
    json({ data: [{ replica_id: 'rs1', replica_name: 'Anna', thumbnail_image_url: 'https://cdn.test/a.jpg' }, { replica_name: 'no id' }] }),
  ]);
  const p = tavusAvatars('k1', { fetch: s.fetch, saveBody: save([]) }, BASE);
  const { providerAvatarId } = await p.trainAvatar({ name: 'Me', trainingVideoUrl: 'https://r2.test/clip.mp4?sig=1' });
  const body = JSON.parse(String(s.calls[0].body)) as Record<string, string>;
  ok('training posts the clip link and name to /replicas', s.calls[0].method === 'POST' && s.calls[0].url === `${BASE}/replicas` && body.train_video_url === 'https://r2.test/clip.mp4?sig=1' && body.replica_name === 'Me');
  ok('the replica id comes back', providerAvatarId === 'r1');
  const pending = await p.avatarStatus('r1');
  ok('training progress "45/100" -> pending 0.45', pending.state === 'pending' && pending.progress === 0.45);
  ok('completed -> ready', (await p.avatarStatus('r1')).state === 'ready');
  const failed = await p.avatarStatus('r2');
  ok('error -> failed with their reason', failed.state === 'failed' && /consent/.test(failed.message));
  const stock = await p.stockAvatars();
  ok('stock replicas listed, rows without an id dropped', stock.length === 1 && stock[0].id === 'rs1' && stock[0].previewImageUrl === 'https://cdn.test/a.jpg');
  ok('stock list asks for system replicas', s.calls[4].url.includes('replica_type=system'));
  ok('every call carries x-api-key, never Authorization', s.calls.every((c) => c.headers['x-api-key'] === 'k1' && !c.headers.authorization));
}

async function rendering(): Promise<void> {
  const saved: string[] = [];
  const s = stubFetch([
    json({ video_id: 'v1', status: 'queued' }),
    json({ video_id: 'v2', status: 'queued' }),
    json({ status: 'generating', generation_progress: '30/100' }),
    json({ status: 'ready' }),
    json({ status: 'ready', download_url: 'https://cdn.tavus.test/v1.mp4' }),
    new Response(new Uint8Array([1, 2]), { status: 200 }),
    json({ status: 'error', status_details: 'Script was empty' }),
    new Response('', { status: 404 }),
    new Response(null, { status: 204 }),
    json({ message: 'forbidden' }, 403),
  ]);
  const p = tavusAvatars('k2', { fetch: s.fetch, saveBody: save(saved) }, BASE);
  await p.renderVideo({ avatarId: 'r1', name: 'Hello', script: 'Hi there' });
  const a = JSON.parse(String(s.calls[0].body)) as Record<string, string>;
  ok('script render sends replica_id + script, no audio', a.replica_id === 'r1' && a.script === 'Hi there' && !('audio_url' in a));
  await p.renderVideo({ avatarId: 'r1', name: 'Hello', script: 'ignored', audioUrl: 'https://r2.test/voice.mp3' });
  const b = JSON.parse(String(s.calls[1].body)) as Record<string, string>;
  ok('audio render sends audio_url and no script', b.audio_url === 'https://r2.test/voice.mp3' && !('script' in b));
  const gen = await p.videoStatus('v1');
  ok('generating 30/100 -> pending 0.3', gen.state === 'pending' && gen.progress === 0.3);
  ok('ready without a link yet -> still pending', (await p.videoStatus('v1')).state === 'pending');
  const ready = await p.videoStatus('v1');
  ok('ready with a link', ready.state === 'ready' && ready.downloadUrl === 'https://cdn.tavus.test/v1.mp4');
  await p.downloadVideo('https://cdn.tavus.test/v1.mp4', '/tmp/out.mp4');
  ok('download written, without the key', saved[0] === '/tmp/out.mp4' && !s.calls[5].headers['x-api-key']);
  const err = await p.videoStatus('v3');
  ok('error -> failed with their reason', err.state === 'failed' && /empty/.test(err.message));
  ok('non-https download refused', (await rejects(p.downloadVideo('http://evil.test/x.mp4', '/tmp/x'))) instanceof ProviderError);
  await p.deleteVideo('gone');
  ok('a 404 delete counts as done, with hard=true', s.calls[7].method === 'DELETE' && s.calls[7].url.endsWith('/videos/gone?hard=true'));
  await p.deleteAvatar('r1');
  ok('avatar hard delete', s.calls[8].method === 'DELETE' && s.calls[8].url.endsWith('/replicas/r1?hard=true'));
  const refused = await rejects(p.deleteAvatar('r9'));
  ok('a refused delete is a ProviderError with the status', refused instanceof ProviderError && refused.status === 403);
  ok('nothing to say is refused before any call', (await rejects(p.renderVideo({ avatarId: 'r', name: 'x' }))) instanceof ProviderError && s.calls.length === 10);
}

function rules(): void {
  ok('consent must be agreed', !parseConsent({ agreed: false, version: CONSENT_VERSION, signedName: 'Sam Lee' }).ok);
  ok('consent must be the current version', !parseConsent({ agreed: true, version: 'old', signedName: 'Sam Lee' }).ok);
  ok('consent must be signed', !parseConsent({ agreed: true, version: CONSENT_VERSION, signedName: ' ' }).ok);
  ok('a good consent passes', parseConsent({ agreed: true, version: CONSENT_VERSION, signedName: ' Sam Lee ' }).ok);
  ok('the statement names the provider and the label', /Tavus/.test(consentText('Tavus')) && /AI-generated/.test(consentText('Tavus')));
  ok('the spoken line carries the name', spokenConsentLine('Sam Lee').startsWith('I, Sam Lee, am currently speaking'));
  const good = { requestKey: 'k-1', projectId: 'a'.repeat(24), avatar: { kind: 'stock', id: 'rs1' }, voice: { source: 'provider', id: 'avatar' }, script: 'Hello world' };
  const p = parseVideoRequest(good);
  ok('a good request parses, title from the script', p.ok && p.value.title === 'Hello world');
  ok('own avatar needs a database id', !parseVideoRequest({ ...good, avatar: { kind: 'own', id: 'rs1' } }).ok);
  ok('empty script refused', !parseVideoRequest({ ...good, script: '   ' }).ok);
  ok('too long script refused', !parseVideoRequest({ ...good, script: 'x'.repeat(5001) }).ok);
  ok('requestKey required', !parseVideoRequest({ ...good, requestKey: '' }).ok);
  ok('150 words = 1.0 min', estimateMinutes(Array(150).fill('w').join(' ')) === 1);
  ok('one word = 0.1 min at least', estimateMinutes('hi') === 0.1);
  ok('4,500 characters with no spaces = 5.0 min (by characters, not 0.1 by words)', estimateMinutes('x'.repeat(4500)) === 5);
  ok('a few very long "words" are estimated by their length', estimateMinutes(Array(3).fill('y'.repeat(900)).join(' ')) === 3.1);
  ok('free plan has no avatar minutes', /not included/.test(planRefusal({ name: 'Free', avatarMinutes: 0 }, 0, 0.1) ?? ''));
  ok('within the minutes passes', planRefusal({ name: 'Pro', avatarMinutes: 20 }, 10, 5) === null);
  ok('past the minutes refused with what is left', /5\.0 min left/.test(planRefusal({ name: 'Pro', avatarMinutes: 20 }, 15, 6) ?? ''));
  ok('output metadata says AI-generated', /AI-generated/.test(outputMetadata('tavus', 'own').comment) && /AI avatar/.test(outputMetadata('tavus', 'stock').description));
}

async function run(): Promise<void> {
  choices();
  await training();
  await rendering();
  rules();
}

run().then(done, (e: unknown) => { ok(`threw: ${(e as Error).message}`, false); done(); });
