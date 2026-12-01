// Run: node --experimental-strip-types lib/studio/__checks__/stream-chat.check.mjs
// The combined stream chat on the client (lib/studio/streamChat.ts) and the comment on stream (lib/stage/chatAir.ts +
// lib/stage/show.ts): state read safely, batches merged without repeats and capped, hide, filter, mask, reply reasons,
// the status line, and the card drawn as one locked overlay that moves above a lower third or a question and that
// Clean feed hides.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const { KEEP, addBatch, filterBy, readState, replyBlock, setHidden, shownText, statusLine } = await import('../streamChat.ts');
const { chatLayers, chatOfLayer, readChatCard } = await import('../../stage/chatAir.ts');
const { applyShow } = await import('../../stage/show.ts');
let fail = 0;
const t = (n, ok, x = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + n + (x ? '  ' + x : '')); };

const msg = (id, platform = 'twitch', extra = {}) => ({ id, platform, author: 'Sam', text: `hi ${id}`, masked: `hi ${id}`, at: 1, badges: [], hidden: false, ...extra });
const statuses = [
  { platform: 'cue', state: 'connected', reason: '', canReply: false, replyReason: 'Replies on the watch page are not available yet.' },
  { platform: 'twitch', state: 'connected', reason: '', canReply: true, replyReason: '' },
  { platform: 'youtube', state: 'paused', reason: 'Paused to save YouTube quota for uploads.', canReply: false, replyReason: 'Needs chat permission.' },
];

const st = readState({ messages: [msg('a'), { id: 'x', platform: 'myspace', text: 'no' }, { id: 'y', platform: 'twitch', text: '' }], statuses, mask: true, air: null });
t('state read, unknown platform and empty text dropped', st?.messages.length === 1 && st.statuses.length === 3 && st.mask === true);
t('bad state refused', readState({ messages: [] }) === null && readState(null) === null);
t('mask defaults on', readState({ messages: [], statuses: [] })?.mask === true);
t('air read only when well formed', readState({ messages: [], statuses: [], air: { id: 'a', platform: 'twitch', author: 'S', text: 'yo' } })?.air?.text === 'yo' && readState({ messages: [], statuses: [], air: { id: 'a', platform: 'x', text: 'yo' } })?.air === null);

const merged = addBatch([msg('a')], [msg('a'), msg('b')]);
t('batch merged, repeat dropped', merged.map((m) => m.id).join() === 'a,b');
t('nothing new keeps the same list', addBatch(merged, [msg('b')]) === merged);
const big = addBatch([], Array.from({ length: KEEP + 30 }, (_, i) => msg(`m${i}`)));
t('list capped to the newest', big.length === KEEP && big[0].id === 'm30');
t('hide marks only that message', setHidden(merged, 'b', true).map((m) => m.hidden).join() === 'false,true');
t('filter by platform', filterBy([msg('a'), msg('b', 'youtube')], 'youtube').length === 1 && filterBy([msg('a')], 'all').length === 1);
t('mask shows the masked text', shownText(msg('a', 'twitch', { text: 'shit', masked: 's***' }), true) === 's***' && shownText(msg('a', 'twitch', { text: 'shit', masked: 's***' }), false) === 'shit');
t('reply allowed on Twitch', replyBlock(msg('a'), statuses) === '');
t('reply refused with the platform reason', replyBlock(msg('a', 'youtube'), statuses) === 'Needs chat permission.');
t('reply refused for a platform with no status', /not connected/.test(replyBlock(msg('a', 'kick'), statuses)));
t('status line names the first problem', statusLine(statuses) === 'YouTube: Paused to save YouTube quota for uploads.');
t('status line empty when all is well', statusLine(statuses.slice(0, 2)) === '');

const card = { id: 'c1', platform: 'youtube', author: 'Ana', text: 'Great show' };
t('card read', readChatCard(card)?.author === 'Ana');
t('card junk is null', readChatCard({ id: 'c', platform: 'youtube', text: '' }) === null && readChatCard({ id: 'c', platform: 'tiktok', text: 'x' }) === null && readChatCard('x') === null);
const [low] = chatLayers(card, { lowerThird: false, question: false });
const [lifted] = chatLayers(card, { lowerThird: true, question: false });
const [overQ] = chatLayers(card, { lowerThird: false, question: true });
t('card layer: locked widget of kind chat', low.type === 'widget' && low.locked && low.props.kind === 'chat' && low.props.accent === '@accent');
t('card layer: carries the comment', chatOfLayer(low.props)?.text === 'Great show');
t('card layer: lifted above a lower third and a question', lifted.y < low.y && overQ.y < low.y);
t('card layer: inside the canvas', low.x + low.w <= 100 && low.y + low.h <= 100 && overQ.y >= 0);
t('nothing on stream: no layer', chatLayers(null, { lowerThird: false, question: false }).length === 0);

const scene = { id: 's', name: 'S', layers: [] };
const show = { rev: 1, clean: false, countdown: { phase: 'idle', durationMs: 0, endsAt: null, remainingMs: 0 }, goal: { on: false, label: '', current: 0, target: 1 }, ticker: { on: false, text: '' }, lowerThird: null, lastMoment: '', chat: card };
const drawn = applyShow(scene, show, { now: 0, offset: 0, moment: null });
t('show draws the card', drawn.layers.some((l) => l.props.kind === 'chat'));
t('clean feed hides it', !applyShow(scene, { ...show, clean: true }, { now: 0, offset: 0, moment: null }).layers.some((l) => l.props.kind === 'chat'));
t('saved scene never keeps it', scene.layers.length === 0);

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall passed');
