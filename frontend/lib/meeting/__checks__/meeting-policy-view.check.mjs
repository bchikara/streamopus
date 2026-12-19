// Run: node --experimental-strip-types lib/meeting/__checks__/meeting-policy-view.check.mjs
// How the workspace's meeting rules read on screen (lib/meeting/policy.ts) and in the assistant panel
// (lib/meeting/assistant.ts): retention labels and which change asks first, audit lines in plain words,
// the meeting chip and the person's own line, why the assistant box is closed by policy, the AI-off note.
import { changeLine, chipText, retentionLabel, retentionShortens, selfLine } from '../policy.ts';
import { aiNote, closedLine } from '../assistant.ts';

let pass = 0;
let fail = 0;
const ok = (name, cond, got) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '-', JSON.stringify(got)); } };

ok('retention labels', retentionLabel(null) === 'Until deleted' && retentionLabel(30) === '30 days' && retentionLabel(365) === '1 year' && retentionLabel(730) === '2 years', [retentionLabel(365), retentionLabel(730)]);
ok('until deleted -> 90 days asks first', retentionShortens(null, 90));
ok('365 -> 30 asks first', retentionShortens(365, 30));
ok('30 -> 365 saves at once', !retentionShortens(30, 365));
ok('30 -> until deleted saves at once', !retentionShortens(30, null));

ok('audit: switch', changeLine({ key: 'aiWriting', from: 'true', to: 'false' }) === 'AI writing: on → off', changeLine({ key: 'aiWriting', from: 'true', to: 'false' }));
ok('audit: retention', changeLine({ key: 'retentionDays', from: 'keep', to: '90' }) === 'Keep meetings: until deleted → 90 days', changeLine({ key: 'retentionDays', from: 'keep', to: '90' }));
ok('audit: transcription', changeLine({ key: 'transcribe', from: 'everyone', to: 'admins' }) === 'Transcription: every meeting → owners and admins only');
ok('audit: assistant', changeLine({ key: 'assistant', from: 'everyone', to: 'host' }) === 'Assistant: anyone signed in → host only');
ok('audit: tool', changeLine({ key: 'tools.slack', from: 'true', to: 'false' }) === 'Slack: on → off');

const live = (o = {}) => ({ transcribe: true, guestsSkipped: false, you: { transcribed: true, reason: null, outside: false, guest: false }, assistant: 'everyone', assistantOn: true, memory: true, aiWriting: true, retentionDays: null, notice: [], ...o });
ok('chip: transcribing', chipText({ paused: false, live: live() }).startsWith('Transcribing this meeting'));
ok('chip: paused', chipText({ paused: true, live: live() }).startsWith('Transcription paused'));
ok('chip: off by the workspace wins over paused', chipText({ paused: true, live: live({ transcribe: false }) }).startsWith('Not transcribed'));
ok('chip: before the rules load, as before', chipText({ paused: false, live: null }).startsWith('Transcribing'));
ok('self: transcribed as usual', selfLine({ optedOut: false, live: live() }) === null);
ok('self: opted out', selfLine({ optedOut: true, live: live() }) === 'You are not transcribed');
ok('self: a guest the workspace skips', selfLine({ optedOut: false, live: live({ you: { transcribed: false, reason: 'x', outside: true, guest: true } }) }) === 'You are not transcribed here');
ok('self: whole meeting off is said by the chip, not twice', selfLine({ optedOut: false, live: live({ transcribe: false, you: { transcribed: false, reason: 'x', outside: false, guest: false } }) }) === null);

const settings = { enabled: false, who: 'everyone' };
ok('closed: assistant off by the workspace', closedLine({ settings, canAsk: false, signedIn: true, policy: 'off' }).startsWith('An admin turned the assistant off'));
ok('closed: host only by the workspace', closedLine({ settings: { enabled: true, who: 'host' }, canAsk: false, signedIn: true, policy: 'host' }).includes('only the host'));
ok('closed: host turned it off (no policy)', closedLine({ settings, canAsk: false, signedIn: true }).startsWith('The host turned'));
ok('AI off note', aiNote({ mode: 'rules', ai: 'off' }).startsWith('AI writing is off for meetings in this workspace'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
