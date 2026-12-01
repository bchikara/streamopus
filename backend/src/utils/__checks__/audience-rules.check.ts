// Checks for the webinar view-only audience (tracker web-audience-mode):
// settings, chat text, admission against capacity, stage invites, the feed
// addresses, adding the feed to the program egress, the shared polls/Q&A copy
// the audience receives, and that every audience socket event has a rule.
//
//   run (from backend/):  npx tsx src/utils/__checks__/audience-rules.check.ts
//
// Pure; needs nothing running.

import fs from 'node:fs';
import path from 'node:path';
import {
  AUDIENCE_DEFAULTS, AUDIENCE_LIMITS, attendeeKey, audienceOf, audiencePatch, audiencePlayer, audiencePushUrl,
  cleanChatText, cleanGuestName, inviteState, isAttendeeKey, mayAdmit, sanitizeAudienceCapacity, withAudienceTarget,
} from '../audienceRules';
import { attendeeMay, audienceInteract } from '../audienceView';
import { applyInteract, emptyInteract, type InteractState } from '../interactState';
import { verdictFor } from '../../socket/payloadGuard';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

// Settings
t('capacity defaults to 1000 when unreadable', sanitizeAudienceCapacity('lots') === AUDIENCE_DEFAULTS.capacity);
t('capacity is clamped and whole', sanitizeAudienceCapacity(0) === 1 && sanitizeAudienceCapacity(99_999_999) === AUDIENCE_LIMITS.capacityMax && sanitizeAudienceCapacity('250.7') === 250);
const patch = audiencePatch({ enabled: false, chat: 'yes', capacity: 40, streamKey: 'mine' });
t('patch takes enabled and capacity, ignores bad types and the key', patch['audience.enabled'] === false && patch['audience.capacity'] === 40 && !('audience.chat' in patch) && !('audience.streamKey' in patch));
t('patch of nothing is empty', Object.keys(audiencePatch(null)).length === 0);
t('older webinars read as defaults', JSON.stringify(audienceOf(undefined)) === JSON.stringify(AUDIENCE_DEFAULTS));

// Chat text and names
t('chat text folds spaces and drops control characters', cleanChatText('  hi\u0007   there \n') === 'hi there');
t('empty chat is refused', cleanChatText('   ') === null && cleanChatText(42) === null);
t('chat is capped', (cleanChatText('x'.repeat(2000)) ?? '').length === AUDIENCE_LIMITS.chatText);
t('guest name falls back to the registration name', cleanGuestName('  ', 'Ada Lovelace') === 'Ada Lovelace' && cleanGuestName(' Ada  L ', 'x') === 'Ada L');

// Admission
const watching = new Set(['a', 'b']);
t('room left: admitted', mayAdmit({ capacity: 3, watching, registrantId: 'c' }));
t('full: the next person waits', !mayAdmit({ capacity: 2, watching, registrantId: 'c' }));
t('full: someone already watching (second tab) is let back in', mayAdmit({ capacity: 2, watching, registrantId: 'a' }));

// Attendee keys never look like account ids
const rid = '0123456789abcdef01234567';
t('attendee key is prefixed', attendeeKey(rid) === `reg-${rid}` && isAttendeeKey(attendeeKey(rid)) && !isAttendeeKey(rid));

// Stage invites
const now = Date.parse('2026-11-27T12:00:00Z');
t('no invite', inviteState(null, now) === 'none' && inviteState({ invitedAt: null }, now) === 'none');
t('fresh invite is open', inviteState({ invitedAt: new Date(now - 60_000) }, now) === 'open');
t('old invite expires', inviteState({ invitedAt: new Date(now - AUDIENCE_LIMITS.inviteMs - 1) }, now) === 'expired');
t('joined invite is used', inviteState({ invitedAt: new Date(now - 60_000), joinedAt: new Date(now - 30_000) }, now) === 'used');
t('a new invite after joining is open again', inviteState({ invitedAt: new Date(now - 10_000), joinedAt: new Date(now - 30_000) }, now) === 'open');

// Feed addresses
const key = 'AbCdEfGhIjKlMnOpQrStUvWx';
t('push url adds the key', audiencePushUrl('rtmp://cue-rtmp:1935/watch/', key) === `rtmp://cue-rtmp:1935/watch/${key}`);
t('no server or bad key: no push', audiencePushUrl('', key) === null && audiencePushUrl('rtmp://x/watch', '../etc') === null);
const player = audiencePlayer('http://localhost:18888/watch', key);
t('player is the playlist and the server-side hls.js', player?.src === `http://localhost:18888/watch/${key}/index.m3u8` && player?.script === `http://localhost:18888/watch/${key}/hls.min.js`);

// Adding the feed to the egress
type T = { format: 'landscape' | 'portrait' | 'square'; urls: string[] | null; quality?: unknown };
const make = (url: string): T => ({ format: 'landscape', urls: [url] });
const both: T[] = [{ format: 'portrait', urls: ['rtmp://a'] }, { format: 'landscape', urls: ['rtmp://b'] }];
const added = withAudienceTarget(both, 'rtmp://feed', make);
t('feed joins the landscape canvas', added.length === 2 && added[1].urls?.join() === 'rtmp://b,rtmp://feed' && added[0].urls?.join() === 'rtmp://a');
t('no landscape canvas: one of its own', withAudienceTarget([both[0]], 'rtmp://feed', make).length === 2);
t('audience only: just the feed', withAudienceTarget([], 'rtmp://feed', make).map((x) => x.urls?.join()).join() === 'rtmp://feed');
t('no feed: unchanged', withAudienceTarget(both, null, make) === both);

// Shared polls and Q&A copy
const caller = (role: 'host' | 'guest', userId: string, n: { i: number }) => ({ role, userId, name: userId, now, newId: () => `id${n.i++}` });
const ids = { i: 1 };
let s: InteractState = emptyInteract();
const step = (r: ReturnType<typeof applyInteract>): void => { if (r.ok) s = r.state; else throw new Error(r.message); };
step(applyInteract(s, { type: 'poll:create', draft: { kind: 'single', question: 'Best?', options: ['A', 'B'], quiz: true, correct: [0], showResults: true } }, caller('host', 'h', ids)));
const pollId = s.polls[0].id;
step(applyInteract(s, { type: 'poll:launch', id: pollId }, caller('host', 'h', ids)));
step(applyInteract(s, { type: 'poll:vote', id: pollId, choice: [s.polls[0].options[0].id] }, caller('guest', attendeeKey(rid), ids)));
step(applyInteract(s, { type: 'qa:settings', moderate: true }, caller('host', 'h', ids)));
step(applyInteract(s, { type: 'qa:ask', text: 'Will there be a replay?', anonymous: false }, caller('guest', attendeeKey(rid), ids)));
const view = audienceInteract(s);
t('attendee vote counted in the tally', view.tallies[pollId]?.voters === 1);
t('quiz answer hidden while the poll is open', view.tallies[pollId]?.options.every((o) => !o.correct) === true);
t('waiting question not shown to the room', view.questions.length === 0);
t('leaderboard not sent to the audience', view.leaderboard.length === 0);
step(applyInteract(s, { type: 'poll:close', id: pollId }, caller('host', 'h', ids)));
t('quiz answer shown once closed', audienceInteract(s).tallies[pollId]?.options.some((o) => o.correct) === true);
t('attendees may ask, upvote and vote only', attendeeMay({ type: 'qa:ask', text: 'x', anonymous: false }) && attendeeMay({ type: 'poll:vote', id: 'p', choice: [] })
  && !attendeeMay({ type: 'qa:status', id: 'q', status: 'hidden' }) && !attendeeMay({ type: 'air', target: null }) && !attendeeMay({ type: 'poll:create', draft: {} }));

// Socket rules
const ack = () => undefined;
t('hello with only an ack passes', verdictFor('audience:hello', [ack]).ok);
t('chat needs text, capped', verdictFor('audience:chat', [{ text: 'hi' }, ack]).ok && !verdictFor('audience:chat', [{ text: 5 }]).ok && !verdictFor('audience:chat', [{ text: 'x'.repeat(5000) }]).ok);
t('hand needs a boolean', verdictFor('audience:hand', [{ up: true }]).ok && !verdictFor('audience:hand', [{ up: 'yes' }]).ok);
t('interact needs an action object', verdictFor('audience:interact', [{ action: { type: 'qa:ask' } }]).ok && !verdictFor('audience:interact', [{ action: 'x' }]).ok);
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'socket/handlers/audienceHandlers.ts'), 'utf8');
const names = [...src.matchAll(/socket\.on\(\s*'([^']+)'/g)].map((m) => m[1]);
t('every audience handler has a rule', names.length === 6 && names.every((n) => verdictFor(n, [{ text: 'a', up: true, action: {} }]).ok));
t('chat, questions, votes and hands are limited', /allowed\('chat'/.test(src) && /allowed\('hand'/.test(src) && /allowed\(limitOf\(action\.type\)/.test(src));

process.stdout.write(`\n${failed ? `${failed} failed` : 'all passed'}\n`);
if (failed) process.exit(1);
