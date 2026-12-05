// Run: node --experimental-strip-types lib/studio/__checks__/scene-visibility.check.mjs
// Scenes show only when something composed is made (a stream, the finished-show recording, or a setup chosen to go live); one status line per role.
import { sceneVisibility } from '../sceneVisibility.ts';
import { crewStatus, guestStatus } from '../statusLine.ts';
let fail = 0;
const t = (name, got, want) => { if (got !== want) { fail++; console.log('FAIL', name, 'got', got); } else console.log('ok  ', name); };
const base = { role: 'host', live: false, programRecording: false, recording: false, setupChosen: false, hasScene: true, planning: false, pending: false };
const v = (over) => sceneVisibility({ ...base, ...over });

t('idle session: no Stream view', v({}).streamToggle, false);
t('idle session: no Scenes tab', v({}).scenesTab, false);
t('idle session: not on air', v({}).onAir, false);
t('idle session: Plan the stream in More', v({}).planInMore, true);
t('plain take with an edit pending: no Send to air', v({ pending: true }).sendToAir, false);
t('setup chosen and a plain take: still no Send to air', v({ setupChosen: true, pending: true }).sendToAir, false);
t('setup chosen: Stream view shows', v({ setupChosen: true }).streamToggle, true);
t('setup chosen: Scenes tab shows', v({ setupChosen: true }).scenesTab, true);
t('setup chosen: no Plan the stream in More', v({ setupChosen: true }).planInMore, false);
t('live: Stream view shows', v({ live: true }).streamToggle, true);
t('live with an edit pending: Send to air', v({ live: true, pending: true }).sendToAir, true);
t('finished-show switch on, no take running: Ready, not on air', v({ programRecording: true }).onAir, false);
t('finished-show recording while a take runs: on air', v({ programRecording: true, recording: true }).onAir, true);
t('setup chosen, nothing going out: Ready, not on air', v({ setupChosen: true }).onAir, false);
t('plain take with a setup chosen: not on air', v({ setupChosen: true, recording: true }).onAir, false);
t('streaming: on air', v({ live: true }).onAir, true);
t('producer sees Ready before the stream too', v({ role: 'producer', setupChosen: true }).onAir, false);
t('guest is never told on air', v({ role: 'guest', live: true }).onAir, false);
t('finished-show recording with an edit pending: Send to air', v({ programRecording: true, pending: true }).sendToAir, true);
t('no scene at all: no Stream view even live', v({ live: true, hasScene: false }).streamToggle, false);
t('planning opens the Scenes tab', v({ planning: true }).scenesTab, true);
t('planning alone does not switch the stage', v({ planning: true }).streamToggle, false);
t('producer follows the same rule', v({ role: 'producer', setupChosen: true }).streamToggle, true);
t('guest never sees scenes, even live', v({ role: 'guest', live: true, setupChosen: true }).streamToggle, false);
t('guest never gets the Scenes tab', v({ role: 'guest', planning: true }).scenesTab, false);
t('guest never gets Send to air', v({ role: 'guest', live: true, pending: true }).sendToAir, false);

const crew = { recording: false, recordingMs: 0, live: false, platforms: [], liveMs: null, audioOnly: false };
t('crew idle', crewStatus(crew).text, 'Not recording');
t('crew recording', crewStatus({ ...crew, recording: true, recordingMs: 723000 }).text, 'Recording · 12:03');
t('crew recording keeps the e2e shape', /Recording (· )?\d+:\d\d/.test(crewStatus({ ...crew, recording: true, recordingMs: 5000 }).text), true);
t('crew live', crewStatus({ ...crew, live: true, platforms: ['YouTube', 'Twitch', 'YouTube'], liveMs: 250000 }).text, 'Live on YouTube, Twitch · 4:10');
t('crew live, nothing known yet', crewStatus({ ...crew, live: true }).text, 'Live');
t('crew both', crewStatus({ ...crew, recording: true, live: true, recordingMs: 61000 }).text, 'Recording and live · 1:01');
t('crew recording is red', crewStatus({ ...crew, recording: true }).tone, 'recording');

const g = { place: 'stage', recording: false, live: false, audioOnly: false };
t('guest idle', guestStatus(g).text, 'Not recording');
t('guest recorded', guestStatus({ ...g, recording: true }).text, 'You’re being recorded');
t('guest recorded, audio only', guestStatus({ ...g, recording: true, audioOnly: true }).text, 'Your mic is being recorded');
t('guest live', guestStatus({ ...g, live: true }).text, 'You’re live');
t('guest backstage while recording and live', guestStatus({ ...g, place: 'backstage', recording: true, live: true }).text, 'Backstage · not seen or recorded');
t('guest backstage is not red', guestStatus({ ...g, place: 'backstage', recording: true }).tone, 'idle');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
