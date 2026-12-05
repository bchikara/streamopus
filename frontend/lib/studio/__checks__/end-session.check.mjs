// Run: node --experimental-strip-types lib/studio/__checks__/end-session.check.mjs
// "End for everyone" says it ends the live stream while one is going out (studio roles audit #4).
import { endConfirm } from '../endSession.ts';
let fail = 0;
const t = (name, ok, got) => { if (!ok) { fail++; console.log('FAIL', name, JSON.stringify(got)); } else console.log('ok  ', name); };

const off = endConfirm({ live: false, platforms: [] }, null);
t('off air: no word about a stream', !/stream/i.test(off.body) && off.confirmLabel === 'End session', off);
const one = endConfirm({ live: true, platforms: ['YouTube'] }, null);
t('live: names the platform and says it ends the stream', one.body.startsWith('This ends the live stream on YouTube') && /stream/i.test(one.title) && one.confirmLabel === 'End stream and session', one);
const two = endConfirm({ live: true, platforms: ['YouTube', 'Twitch', 'YouTube'] }, null);
t('live on two: both named once', two.body.includes('on YouTube and Twitch,'), two);
const none = endConfirm({ live: true, platforms: [] }, null);
t('live, platforms unknown: every destination', none.body.includes('on every destination'), none);
const up = endConfirm({ live: true, platforms: ['Twitch'] }, 'Sam is still uploading.');
t('live with uploads: keeps the upload warning', up.body.includes('ends the live stream') && up.body.endsWith('Sam is still uploading.'), up);
const offUp = endConfirm({ live: false, platforms: [] }, 'Sam is still uploading.');
t('off air with uploads: the warning alone, as before', offUp.body === 'Sam is still uploading.', offUp);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
