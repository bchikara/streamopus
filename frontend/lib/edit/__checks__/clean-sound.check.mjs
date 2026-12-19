// Run: node --experimental-strip-types lib/edit/__checks__/clean-sound.check.mjs
// Sound clean-up in the editor (lib/edit/cleanSound.ts): which tracks are cleaned, how the preview swaps in the
// cleaned copy (and stops playing the camera's own sound), and the one-line status.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const C = await import('../cleanSound.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const ref = (trackId, more = {}) => ({ trackId, url: `/api/stream/track/${trackId}`, format: 'video/webm', duration: 60, ...more });
const source = {
  recordingId: 'r', sessionKey: 's', title: 'T', duration: 60, audioOnly: false, hasTranscript: false,
  people: [
    { id: 'ada', name: 'Ada', video: ref('camA'), audio: ref('micA', { format: 'audio/webm' }) },
    { id: 'bo', name: 'Bo', video: ref('camB', { hasAudio: true }) },
    { id: 'cy', name: 'Cy', screen: ref('scrC') },
  ],
};

t('sound tracks: own sound file first, else the camera with sound, nobody else', C.soundTracks([source]).join() === 'micA,camB');
t('sound tracks are listed once across sources', C.soundTracks([source, source]).join() === 'micA,camB');
const light = () => 'light';
const strong = () => 'strong';
t('nothing ready: the very same source (the player is not rebuilt)', C.withCleanSound(source, new Set(), light) === source);
t('a ready track that is not in the source changes nothing', C.withCleanSound(source, new Set(['other:light']), light) === source);
t('a copy at another strength is not used', C.withCleanSound(source, new Set(['micA:light']), strong) === source);

const heard = C.withCleanSound(source, new Set(['micA:strong', 'camB:strong']), strong);
const ada = heard.people[0];
const bo = heard.people[1];
t('Ada is heard from her cleaned copy', ada.audio.url === '/api/stream/track/micA?v=clean-strong' && ada.audio.trackId === 'micA' && ada.audio.format === 'audio/mp4');
t('Bo is heard from the cleaned copy of his camera\'s sound', bo.audio?.url === '/api/stream/track/camB?v=clean-strong' && bo.audio.duration === 60);
t('Bo\'s camera keeps its picture but is no longer heard', bo.video.trackId === 'camB' && bo.video.hasAudio === false);
t('people without sound are untouched', heard.people[2] === source.people[2]);
t('the original source is not changed', source.people[1].video.hasAudio === true && !source.people[1].audio);

t('amount: 40 unless the edit says strong (80) or has a slider amount', C.editCleanAmount({}) === 40 && C.editCleanAmount({ enhanceLevel: 'strong' }) === 80 && C.editCleanAmount({ enhanceLevel: 'strong', enhanceAmount: 60 }) === 60);
t('stored names: 40 is light, 80 strong, others a<amount>', C.strengthKey(40) === 'light' && C.strengthKey(80) === 'strong' && C.strengthKey(60) === 'a60');
const people = { audio: { loudness: '-16', enhance: true, enhanceAmount: 30 }, people: { ada: { voice: { clean: 90 } } } };
t('a person\'s own strength wins, others use the edit\'s', C.personCleanAmount(people, 'ada') === 90 && C.personCleanAmount(people, 'bo') === 30);
const wanted = C.wantedCopies([source], (id) => (id === 'ada' ? 'a90' : 'light'));
t('copies are asked for by strength', JSON.stringify([...wanted]) === '[["a90",["micA"]],["light",["camB"]]]', JSON.stringify([...wanted]));
const mixed = C.withCleanSound(source, new Set(['micA:a90', 'camB:light']), (id) => (id === 'ada' ? 'a90' : 'light'));
t('each person is heard at their own strength', mixed.people[0].audio.url.endsWith('?v=clean-a90') && mixed.people[1].audio.url.endsWith('?v=clean-light'));
t('labels: light, strong, or a percentage', C.strengthLabel({}) === 'light' && C.strengthLabel({ enhanceLevel: 'strong' }) === 'strong' && C.strengthLabel({ enhanceAmount: 70 }) === '70%');
t('on only when enhance is true', C.cleanOn({ audio: { loudness: '-16', enhance: true } }) && !C.cleanOn({ audio: { loudness: '-16' } }));

const v = (trackId, status, progress = 0) => ({ trackId, status, progress });
t('off says nothing', C.cleanLine([v('a', 'preparing', 0.5)], false).text === '');
t('preparing: one share for all voices, with how many are done', C.cleanLine([v('a', 'ready', 1), v('b', 'preparing', 0.5)], true).text === 'Preparing clean sound… 75% · 1 of 2 voices');
t('one voice preparing has no count', C.cleanLine([v('a', 'queued')], true).text === 'Preparing clean sound… 0%');
t('all ready', C.cleanLine([v('a', 'ready', 1), v('b', 'ready', 1)], true).tone === 'ready' && C.cleanLine([v('a', 'ready', 1)], true).text === 'Playing the cleaned voice.');
t('a failure is said calmly and says exports still apply it', /exports still apply it/.test(C.cleanLine([v('a', 'ready', 1), v('b', 'error')], true).text) && C.cleanLine([v('a', 'error')], true).tone === 'failed');
t('working and ready sets', C.stillWorking([v('a', 'ready'), v('b', 'queued')]) && !C.stillWorking([v('a', 'ready'), v('b', 'error')]) && [...C.readySet([v('a', 'ready'), v('b', 'error')])].join() === 'a:light' && [...C.readySet([{ ...v('a', 'ready'), strength: 'a60' }])].join() === 'a:a60');

// Studio sound (the fuller chain on the server, backend services/cleanSound/studio.ts).
const studio = { loudness: '-16', enhance: true, enhanceMode: 'studio' };
t('studio: 60 by default, its own stored names', C.editCleanAmount(studio) === 60 && C.strengthKey(60, 'studio') === 's60' && C.modeOf(studio) === 'studio' && C.modeOf({}) === 'clean');
t('studio: the slider amount wins over the default', C.editCleanAmount({ ...studio, enhanceAmount: 30 }) === 30);
const sdoc = { audio: { ...studio, enhanceAmount: 70 }, people: { ada: { voice: { clean: 0 } }, bo: { voice: { clean: 40 } } } };
t('studio: each person\'s copy, 0 means as recorded (no copy)', C.personStrength(sdoc, 'ada') === null && C.personStrength(sdoc, 'bo') === 's40' && C.personStrength(sdoc, 'cy') === 's70');
t('noise removal at 0 also asks for nothing', C.personStrength({ audio: { loudness: '-16', enhanceAmount: 0 }, people: {} }, 'x') === null);
const strengthOf = (id) => C.personStrength(sdoc, id);
const two = { ...source, people: [{ id: 'ada', name: 'Ada', audio: ref('micA') }, { id: 'bo', name: 'Bo', audio: ref('micB') }] };
t('nobody at 0 is asked for or swapped', [...C.wantedCopies([two], strengthOf)].map(([k, ids]) => `${k}:${ids}`).join() === 's40:micB'
  && C.withCleanSound(two, new Set(['micA:s70', 'micB:s40']), strengthOf).people[0] === two.people[0]
  && C.withCleanSound(two, new Set(['micB:s40']), strengthOf).people[1].audio.url === '/api/stream/track/micB?v=clean-s40');
t('studio lines', C.cleanLine([v('a', 'queued')], true, 'studio').text === 'Preparing studio sound… 0%' && C.cleanLine([v('a', 'ready', 1)], true, 'studio').text === 'Playing the voice with studio sound.');
t('studio hints: 0 is as recorded, the default range keeps the room', C.amountHint(0, 'studio').startsWith('As recorded') && /room/.test(C.amountHint(60, 'studio')) && C.strengthLabel(studio) === 'studio 60%');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
