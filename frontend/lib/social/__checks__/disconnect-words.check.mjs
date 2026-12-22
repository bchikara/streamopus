// Pins the words of the disconnect confirm (lib/social/disconnectWords.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/disconnect-words.check.mjs
import assert from 'node:assert/strict';
import { disconnectLines } from '../disconnectWords.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { process.stderr.write(`FAIL ${name}\n`); throw e; } };
const none = { scheduledPosts: 0, drafts: 0, autopilot: false, comments: 0, alerts: false };

t('a busy YouTube channel names everything that stops', () => {
  assert.deepEqual(disconnectLines({ ...none, platform: 'youtube', scheduledPosts: 3, drafts: 1, autopilot: true, comments: 12, alerts: true }, 'YouTube'), [
    '3 scheduled posts to it are cancelled.',
    'Publisher autopilot stops posting to it.',
    '1 Publisher draft waiting for approval goes.',
    '12 comments in Publish > Comments are deleted.',
    'Going live on YouTube by signing in stops (a stream key still works).',
    'Stream alerts from it stop.',
    'Results for its posts stop updating. Videos already posted stay on YouTube.',
  ]);
});

t('an idle LinkedIn account says only what always happens', () => {
  assert.deepEqual(disconnectLines({ ...none, platform: 'linkedin' }, 'LinkedIn'), ['Results for its posts stop updating. Videos already posted stay on LinkedIn.']);
});

t('singular counts read right; comment platforms without comments still say replies stop', () => {
  const l = disconnectLines({ ...none, platform: 'instagram', scheduledPosts: 1 }, 'Instagram');
  assert.equal(l[0], '1 scheduled post to it is cancelled.');
  assert.ok(l.includes('Replying to its comments from Cue stops.'));
});

process.stdout.write(`${passed} passed\n`);
