// Run: node --experimental-strip-types lib/alerts/__checks__/source-status.check.mjs
// Alert sources as Settings and the studio read them (lib/alerts/sourceStatus.ts): the server's list read
// safely and in a fixed order, junk and unsafe webhook links dropped, one calm line per source (red only to
// fix), and the studio's one line naming who is listening and the first source that needs a look.
const { readSources, readLiveMap, sourceLine, studioSourcesLine, takesToken, TOKEN_HELP } = await import('../sourceStatus.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const raw = [
  { platform: 'kofi', setUp: true, connected: true, enabled: true, name: 'Ko-fi', status: 'connected', webhookUrl: 'https://api.cue.test/api/alert-sources/hooks/kofi/abc' },
  { platform: 'twitch', setUp: false, connected: false, enabled: false },
  { platform: 'myspace', setUp: true },
  'junk',
  { platform: 'streamlabs', setUp: true, connected: true, enabled: true, status: 'reconnect', lastError: 'Streamlabs did not accept the socket token.' },
  { platform: 'streamelements', setUp: true, connected: true, enabled: true, webhookUrl: 'javascript:alert(1)', live: { state: 'listening' } },
  { platform: 'youtube', setUp: true, connected: true, enabled: false, name: 'My Channel' },
];
const list = readSources(raw);
t('fixed order, unknown platforms dropped', list.map((s) => s.platform).join() === 'twitch,youtube,streamlabs,streamelements,kofi');
t('unsafe webhook link dropped', list.find((s) => s.platform === 'streamelements').webhookUrl === undefined && list.find((s) => s.platform === 'kofi').webhookUrl.startsWith('https://'));
t('not an array: empty', readSources(null).length === 0);

const line = (p) => sourceLine(list.find((s) => s.platform === p));
t('not set up: calm sentence', line('twitch').tone === 'calm' && /coming soon to Cue/.test(line('twitch').text));
t('refused token: red with the server words', line('streamlabs').tone === 'fix' && line('streamlabs').text.startsWith('Streamlabs did not'));
t('switched off: calm, names the channel', line('youtube').tone === 'calm' && line('youtube').text.includes('My Channel') && line('youtube').text.includes('Off'));
t('listening while live', line('streamelements').tone === 'good' && line('streamelements').text === 'Listening');
t('connected, not live: starts when you go live', /go live/.test(line('kofi').text));
t('quota pause stays calm', sourceLine({ platform: 'youtube', label: 'YouTube', setUp: true, connected: true, enabled: true, live: { state: 'paused-quota' } }).tone === 'calm');

const live = readLiveMap({ twitch: { state: 'listening' }, youtube: { state: 'idle' }, bogus: { state: 'listening' }, kofi: { state: 'nope' } });
t('live map keeps known platforms and states only', Object.keys(live).join() === 'twitch,youtube');
const s1 = studioSourcesLine(live);
t('studio line: who listens and who waits', s1.text === 'Listening: Twitch. YouTube: waiting for your stream.' && s1.tone === 'good');
const s2 = studioSourcesLine({ twitch: { state: 'listening' }, streamlabs: { state: 'reconnect' } });
t('studio line: the source to fix comes first, in red', s2.tone === 'fix' && s2.text.startsWith('Streamlabs: reconnect needed'));
t('studio line: nothing live, nothing shown', studioSourcesLine({}) === null);
t('pasted tokens: Streamlabs, StreamElements, Ko-fi only', takesToken('kofi') && takesToken('streamlabs') && !takesToken('twitch') && !takesToken('youtube') && Boolean(TOKEN_HELP.kofi.where));

console.log(fail ? `\n${fail} failed` : '\nall passed');
process.exit(fail ? 1 : 0);
