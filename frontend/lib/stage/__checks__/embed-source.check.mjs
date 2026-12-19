// Run: node lib/stage/__checks__/embed-source.check.mjs  (bundles the modules with esbuild first)
// Video and slides embeds as a scene source (lib/stage/embed.ts, twin backend utils/embedSource.ts):
// only YouTube, Vimeo, Twitch clips and Google Slides links are accepted, anything else (other hosts,
// look-alike hosts, http, credentials, odd ports, javascript:, bad ids) is refused; the frame address is
// always Cue's own player address built from the id; both twins agree on every case; the server's scene
// rules keep an allowed link and blank any other on an embed layer, and leave browser sources as before.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'node_modules', '.cue-check');
const bundle = (src, name) => { const out = path.join(dir, name); execSync(`npx --no-install esbuild "${src}" --bundle --platform=node --format=esm --outfile="${out}" --log-level=error`, { cwd: root }); return out; };
const front = await import(bundle('lib/stage/embed.ts', 'embed-front.mjs'));
const back = await import(bundle('../backend/src/utils/embedSource.ts', 'embed-back.mjs'));
const schema = await import(bundle('../backend/src/utils/sceneSchema.ts', 'scene-schema-embed.mjs'));
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const YES = [
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://youtu.be/dQw4w9WgXcQ?t=10', 'youtube', 'dQw4w9WgXcQ'],
  ['https://m.youtube.com/shorts/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://youtube.com/live/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
  ['https://vimeo.com/76979871', 'vimeo', '76979871'],
  ['https://vimeo.com/76979871/abc123def0', 'vimeo', '76979871'],
  ['https://player.vimeo.com/video/76979871', 'vimeo', '76979871'],
  ['https://clips.twitch.tv/FunnyClipSlug-abc_123', 'twitch-clip', 'FunnyClipSlug-abc_123'],
  ['https://www.twitch.tv/somechannel/clip/FunnyClipSlug', 'twitch-clip', 'FunnyClipSlug'],
  ['https://clips.twitch.tv/embed?clip=FunnyClipSlug&parent=x', 'twitch-clip', 'FunnyClipSlug'],
  ['https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#slide=id.p', 'slides', '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'],
  ['https://docs.google.com/presentation/d/e/2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz/pub?start=false', 'slides', '2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz'],
];
const NO = [
  'http://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://evilyoutube.com/watch?v=dQw4w9WgXcQ',
  'https://user:pw@youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com:8443/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ%22onload', 'javascript:alert(1)', 'data:text/html,<script>alert(1)</script>',
  'https://vimeo.com/channels/staffpicks', 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit',
  'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'https://www.twitch.tv/somechannel', 'https://example.com/', '', 42, null,
  'https://clips.twitch.tv/bad%22slug', 'https://www.youtube.com/redirect?q=https://evil.example',
];
for (const [url, provider, id] of YES) {
  const a = front.parseEmbed(url), b = back.parseEmbed(url);
  t(`accepts ${url.slice(0, 60)}`, a?.provider === provider && a?.id === id && JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a));
}
for (const url of NO) {
  const a = front.parseEmbed(url), b = back.parseEmbed(url);
  t(`refuses ${String(url).slice(0, 60)}`, a === null && b === null, JSON.stringify(a));
}

const ALLOWED_SRC = /^https:\/\/(www\.youtube-nocookie\.com\/embed\/|player\.vimeo\.com\/video\/|clips\.twitch\.tv\/embed\?|docs\.google\.com\/presentation\/d\/)/;
for (const [url] of YES) {
  const e = front.parseEmbed(url);
  const src = front.embedSrc(e, 'studio.cue.example', false);
  t(`player address for ${e.provider} is Cue's own`, ALLOWED_SRC.test(src) && src === back.embedSrc(e, 'studio.cue.example', false), src);
}
t('muted unless sound is on', front.embedSrc(front.parseEmbed(YES[0][0]), 'h').includes('mute=1') && front.embedSrc(front.parseEmbed(YES[0][0]), 'h', true).includes('mute=0'));
t('Twitch gets the parent host', front.embedSrc(front.parseEmbed(YES[8][0]), 'studio.cue.example').includes('parent=studio.cue.example'));

const layer = (props) => ({ id: 'l1', type: 'web', name: 'Embed', x: 0, y: 0, w: 50, h: 50, props });
const clean = (props) => schema.sanitizeScenes([{ id: 's1', name: 'S', layers: [layer(props)] }])[0].layers[0].props;
const kept = clean({ url: YES[0][0], embed: 'link', sound: true });
t('server keeps an allowed embed link and names its provider', kept.url === YES[0][0] && kept.embed === 'youtube' && kept.sound === true, JSON.stringify(kept));
const blanked = clean({ url: 'https://evil.example/page', embed: 'youtube' });
t('server blanks a link outside the allowlist on an embed layer', blanked.url === '' && blanked.embed === 'link', JSON.stringify(blanked));
const browser = clean({ url: 'https://streamlabs.com/alert-box/v3/abc', widget: 'alertbox' });
t('browser sources are cleaned as before', browser.url === 'https://streamlabs.com/alert-box/v3/abc' && browser.widget === 'alertbox' && browser.embed === undefined, JSON.stringify(browser));

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
