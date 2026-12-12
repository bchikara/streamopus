// Regression checks for the last open items of the security review of
// 2026-11-25 (docs/security/REVIEW_2026-11-25.md): socket payload validation
// for every handler, per-person chat / reaction / Q&A limits, room moves on a
// role change (M2 note) and unguessable poster frames (L6).
//
//   run (from backend/):  npx tsx src/utils/__checks__/socket-security.check.ts
//
// Pure rules, fakes for the socket server and the stores, and source scans
// that keep the wiring in place. Needs nothing running.

import fs from 'node:fs';
import path from 'node:path';
import { checkPayload, fieldOk, withinSize } from '../socketPayload';
import { EVENT_RULES, DYNAMIC_EVENTS } from '../../socket/eventRules';
import { guardPayloads, verdictFor } from '../../socket/payloadGuard';
import { allowOrSlowDown, memoryHits, setSocketHitStoreForChecks, SOCKET_LIMITS, takeSocketToken } from '../../services/socketRateLimit';
import { memoryStore, setStudioStoreForChecks } from '../../services/studioStore';
import { moveSockets } from '../../services/roleChange';
import { presenterView } from '../../services/presenterFeed';
import { newPosterKey, POSTER_KEY, posterPath } from '../../services/posterUrl';
import type { StageState } from '../../services/stageState';
import { DEFAULT_SHOW } from '../showState';
import type { Server, Socket } from 'socket.io';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const SRC = path.join(__dirname, '..', '..');
const ROOT = path.join(SRC, '..', '..');
const src = (rel: string): string => fs.readFileSync(path.join(SRC, rel), 'utf8');
const SID = '0123456789abcdef01234567';
const UID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

function validator(): void {
  t('id: 24 hex', fieldOk('id', SID) && !fieldOk('id', 'x') && !fieldOk('id', 5));
  t('id?: missing, null and empty pass', fieldOk('id?', undefined) && fieldOk('id?', null) && fieldOk('id?', ''));
  t('str:N caps length', fieldOk('str:3', 'abc') && !fieldOk('str:3', 'abcd') && !fieldOk('str:3', 3));
  t('num is finite', fieldOk('num', 1.5) && !fieldOk('num', Number.NaN) && !fieldOk('num', '1'));
  t('bool, obj, arr', fieldOk('bool', false) && fieldOk('obj', {}) && !fieldOk('obj', []) && fieldOk('arr:2', [1, 2]) && !fieldOk('arr:2', [1, 2, 3]));
  t('an unknown rule never passes', !fieldOk('string', 'a') && !fieldOk('id!', SID));
  t('size: small passes, big fails', withinSize({ a: 'x'.repeat(100) }, 200) && !withinSize({ a: 'x'.repeat(300) }, 200));
  let deep: unknown = 1;
  for (let i = 0; i < 40; i++) deep = { d: deep };
  t('size: too deep fails', !withinSize(deep, 1_000_000));
  t('size: huge array refused without walking it all', !withinSize(new Array(100_000).fill(0), 8192));
  const rule = { fields: { sessionId: 'id', message: 'str:10' } };
  t('payload ok', checkPayload(rule, [{ sessionId: SID, message: 'hi', extra: 1 }]).ok);
  t('payload missing', !checkPayload(rule, [undefined]).ok && !checkPayload(rule, [null]).ok);
  t('payload not an object', !checkPayload(rule, ['x']).ok && !checkPayload(rule, [[SID]]).ok);
  t('payload bad field', !checkPayload(rule, [{ sessionId: 'nope', message: 'hi' }]).ok);
  t('payload over the size cap', !checkPayload({ fields: {}, maxBytes: 100 }, [{ junk: 'x'.repeat(200) }]).ok);
  t('bare arg', checkPayload({ arg: 'id' }, [SID]).ok && !checkPayload({ arg: 'id' }, [{ sessionId: SID }]).ok);
  t('ack callback is not the payload', checkPayload(rule, [{ sessionId: SID, message: 'a' }, () => undefined]).ok);
  t('optional payload may be left out', checkPayload({ optional: true, fields: { sessionId: 'id?' } }, []).ok);
}

function events(): void {
  t('unknown event refused', !verdictFor('totally-new', [{}]).ok);
  t('prototype names are not rules', !verdictFor('constructor', [{}]).ok && !verdictFor('__proto__', [{}]).ok);
  t('chat-message over 4000 chars refused', !verdictFor('chat-message', [{ sessionId: SID, message: 'x'.repeat(4001) }]).ok);
  t('chat-message ok', verdictFor('chat-message', [{ sessionId: SID, message: 'hello', type: 'text', timestamp: Date.now() }]).ok);
  t('send-reaction long emoji refused', !verdictFor('send-reaction', [{ sessionId: SID, emoji: 'x'.repeat(17) }]).ok);
  t('stage:set with a non-id user refused', !verdictFor('stage:set', [{ sessionId: SID, userId: { $ne: 1 } }]).ok);
  t('destructuring handler never sees null', !verdictFor('camera-state-changed', [null]).ok);
  t('media:stop with no payload ok (MediaSidebar)', verdictFor('media:stop', []).ok);
  t('leave-studio takes a bare id', verdictFor('leave-studio', [SID]).ok && !verdictFor('leave-studio', [{}]).ok);
  t('join-studio needs studioId', verdictFor('join-studio', [{ studioId: SID, userName: 'Sam' }]).ok && !verdictFor('join-studio', [{ userName: 'Sam' }]).ok);
  t('board:ops a big but legal batch passes', verdictFor('board:ops', [{ sessionId: SID, ops: new Array(40).fill({ t: 'stroke', pts: new Array(512).fill(0.5) }) }]).ok);

  // Every handler registered in the code has a rule (and so is validated).
  const files = [...fs.readdirSync(path.join(SRC, 'socket/handlers')).map((f) => `socket/handlers/${f}`), 'services/socketService.ts'];
  const names = new Set<string>();
  for (const f of files) for (const m of src(f).matchAll(/socket\.on\(\s*'([^']+)'/g)) names.add(m[1]);
  for (const n of [...DYNAMIC_EVENTS.breakout, ...DYNAMIC_EVENTS.prompter]) names.add(n);
  for (const n of ['disconnect', 'disconnecting']) names.delete(n);
  const missing = [...names].filter((n) => !EVENT_RULES[n]);
  t(`every socket handler has a payload rule (${names.size} events)`, missing.length === 0);
  if (missing.length) process.stdout.write(`     missing: ${missing.join(', ')}\n`);
  const prompterKeys = [...src('socket/handlers/prompterHandlers.ts').matchAll(/^\s+'(prompter:[^']+)':/gm)].map((m) => m[1]);
  t('prompter handler names match the rule list', prompterKeys.length > 0 && prompterKeys.every((k) => DYNAMIC_EVENTS.prompter.includes(k)));
  const breakout = /const ACTIONS: BreakoutAction\[\] = \[([^\]]+)\]/.exec(src('socket/handlers/breakoutHandlers.ts'))?.[1] ?? '';
  const actions = [...breakout.matchAll(/'([^']+)'/g)].map((m) => `breakout:${m[1]}`);
  t('breakout actions match the rule list', actions.length > 0 && actions.every((a) => DYNAMIC_EVENTS.breakout.includes(a)));
  t('guard installed on every connection', /guardPayloads\(socket\)/.test(src('services/socketService.ts')));
}

function guard(): void {
  let mw: ((packet: unknown[], next: () => void) => void) | null = null;
  guardPayloads({ id: 's1', use: (fn: typeof mw) => { mw = fn; } } as unknown as Socket);
  let passed = 0;
  let acked: unknown = null;
  const run = (packet: unknown[]) => (mw as unknown as (p: unknown[], n: () => void) => void)(packet, () => { passed++; });
  run(['chat-typing-start', { sessionId: SID }]);
  run(['chat-typing-start', 'nonsense']);
  run(['board:get', { sessionId: 'bad' }, (r: unknown) => { acked = r; }]);
  t('guard: good packet passes, bad dropped', passed === 1);
  t('guard: a refused packet answers its ack with ok false', (acked as { ok?: boolean } | null)?.ok === false);
}

async function limits(): Promise<void> {
  let now = 1_000_000;
  setSocketHitStoreForChecks(memoryHits(() => now));
  const max = SOCKET_LIMITS.chat.max;
  const results: boolean[] = [];
  for (let i = 0; i < max + 2; i++) results.push((await takeSocketToken('chat', SID, UID)).ok);
  t(`chat: ${max} pass, then refused`, results.slice(0, max).every(Boolean) && !results[max] && !results[max + 1]);
  t('chat: another person is not affected', (await takeSocketToken('chat', SID, 'b'.repeat(24))).ok);
  t('chat: the same person in another session is not affected', (await takeSocketToken('chat', 'c'.repeat(24), UID)).ok);
  t('reactions count apart from chat', (await takeSocketToken('reaction', SID, UID)).ok);
  const refused = await takeSocketToken('chat', SID, UID);
  t('refusal says when to try again', !refused.ok && refused.retryMs > 0 && refused.retryMs <= SOCKET_LIMITS.chat.windowMs);
  now += SOCKET_LIMITS.chat.windowMs + 1;
  t('chat: allowed again after the window', (await takeSocketToken('chat', SID, UID)).ok);
  const sent: Array<{ event: string; data: unknown }> = [];
  const sock = { emit: (event: string, data: unknown) => { sent.push({ event, data }); } };
  for (let i = 0; i < SOCKET_LIMITS.question.max; i++) await allowOrSlowDown(sock, 'question', SID, UID);
  const ok = await allowOrSlowDown(sock, 'question', SID, UID);
  const notice = sent.find((s) => s.event === 'slow-down')?.data as { kind?: string; message?: string; sessionId?: string } | undefined;
  t('too many questions: refused with a calm slow-down to the sender', !ok && notice?.kind === 'question' && notice.sessionId === SID && /Wait/.test(notice.message ?? ''));
  t('no user, no token', !(await allowOrSlowDown(sock, 'chat', SID, undefined)));
  setSocketHitStoreForChecks(null);
  t('chat handler is limited', /allowOrSlowDown\(socket, 'chat'/.test(src('socket/handlers/chatHandlers.ts')));
  t('reactions are limited', /allowOrSlowDown\(socket, 'reaction'/.test(src('socket/handlers/mediaStateHandlers.ts')));
  t('Q&A and polls use the shared limiter', /takeSocketToken\(limitOf\(action\)/.test(src('socket/handlers/interactHandlers.ts')) && !/const stamps = new Map/.test(src('socket/handlers/interactHandlers.ts')));
  const fe = fs.readFileSync(path.join(ROOT, 'frontend/components/studio/useChatRefusal.ts'), 'utf8');
  t('chat composer shows the slow-down note', /'slow-down'/.test(fe) && /maxLength=\{4000\}/.test(fs.readFileSync(path.join(ROOT, 'frontend/components/studio/chat/ChatComposer.tsx'), 'utf8')));
}

interface FakeSock { id: string; data: Record<string, unknown>; rooms: Set<string>; join: (r: string) => void; leave: (r: string) => void; emit: () => void }

function fakeIo(sockets: FakeSock[]): Server {
  const inRooms = (rooms: string | string[]) => {
    const want = Array.isArray(rooms) ? rooms : [rooms];
    return sockets.filter((s) => want.some((r) => s.rooms.has(r)));
  };
  const chain = { emit: () => true, except: () => chain, to: () => chain };
  return { in: (r: string | string[]) => ({ fetchSockets: async () => inRooms(r) }), to: () => chain, of: () => ({ sockets: new Map(), adapter: {} }), serverSideEmit: () => true } as unknown as Server;
}

function sock(id: string, userId: string, rooms: string[]): FakeSock {
  const s: FakeSock = { id, data: { userId, roles: new Map([[SID, { role: 'producer', at: Date.now() }]]) }, rooms: new Set([id, ...rooms]), join: (r) => { s.rooms.add(r); }, leave: (r) => { s.rooms.delete(r); }, emit: () => undefined };
  return s;
}

async function roles(): Promise<void> {
  setStudioStoreForChecks(memoryStore());
  const control = `studio:${SID}:control`;
  // A studio tab that never joined its personal room, a second tab that did, a presenter tab, someone else.
  const tab = sock('a', UID, [`studio:${SID}`, control]);
  const tab2 = sock('b', UID, [`studio:${SID}`, control, `user:${UID}`]);
  const presenter = sock('c', UID, [`studio:${SID}:presenter`]);
  presenter.data.presenterOf = { [SID]: 'producer' };
  const other = sock('d', 'b'.repeat(24), [`studio:${SID}`, control]);
  const n = await moveSockets(fakeIo([tab, tab2, presenter, other]), SID, UID, 'guest');
  t('role change finds every socket of that person', n === 3);
  t('producer to guest: every studio tab leaves the control room at once', !tab.rooms.has(control) && !tab2.rooms.has(control));
  t('producer to guest: someone else stays in control', other.rooms.has(control));
  t('producer to guest: cached role dropped', !(tab.data.roles as Map<string, unknown>).has(SID));
  t('producer to guest: presenter tab becomes a guest tab', (presenter.data.presenterOf as Record<string, string>)[SID] === 'guest');
  tab.rooms.add(`studio:${SID}:prompter`);
  await moveSockets(fakeIo([tab]), SID, UID, 'producer');
  t('guest to producer: joins control, leaves the guests\' prompter room', tab.rooms.has(control) && !tab.rooms.has(`studio:${SID}:prompter`));
  const state = {
    sessionId: SID, hostId: 'h', stage: ['h'], order: ['h'], looks: {}, producers: [] as string[], talks: [], talkback: [],
    scene: { setupId: 'set', setupName: 'Secret setup', sceneId: 'a', scenes: [{ id: 'b' }], active: { id: 'a' }, brand: {}, pending: true },
    guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: DEFAULT_SHOW, serverNow: 1, next: { sceneId: 'b' }, needConsent: [], presenters: [],
  } as unknown as StageState;
  t('presenter tab opened as producer gets the guest view once no longer a producer', presenterView(state, { userId: UID, presenterOf: { [SID]: 'producer' } }) !== state);
  t('presenter tab of a current producer keeps the full state', presenterView({ ...state, producers: [UID] } as StageState, { userId: UID, presenterOf: { [SID]: 'producer' } }).sessionId === SID);
  t('roleChange moves sockets found through the crew, studio and presenter rooms, not only user:<id>', /sessionSocketsOf\(io, sessionId, userId\)/.test(src('services/roleChange.ts')) && /crewRoomOf\(sessionId\), `studio:\$\{sessionId\}`, presenterRoomOf\(sessionId\), `user:\$\{userId\}`/.test(src('services/crewRoom.ts')));
}

function posters(): void {
  const k = newPosterKey();
  t('poster key: 32 url-safe chars', POSTER_KEY.test(k) && k !== newPosterKey());
  t('poster key never an ObjectId shape', !POSTER_KEY.test(SID));
  t('poster path', posterPath(k) === `/api/stream/poster/${k}`);
  const routes = src('routes/streamRoutes.ts');
  t('poster route is public by key', /'\/poster\/:key', publicFileLimiter, streamController\.streamPoster/.test(routes));
  t('old id route needs sign-in', /'\/thumbnail\/:recordingId', publicFileLimiter, protect,/.test(routes));
  t('old id route checks view access', /canInProject\(userId, rec\.projectId, 'view'\)/.test(src('controllers/streamController.ts')));
  t('Recording has posterKey with a unique index', /posterKey: \{ type: String \}/.test(src('models/Project.ts')) && /index\(\{ posterKey: 1 \}, \{ unique: true/.test(src('models/Project.ts')));
  t('new picture renews the key (designer, poster job)', /POSTER_RESET/.test(src('services/thumbnails/targets.ts')) && /POSTER_RESET/.test(src('queues/audioExtractionQueue.ts')));
  for (const f of ['controllers/libraryController.ts', 'controllers/editLibraryController.ts', 'controllers/projectController.ts', 'services/editSources.ts', 'controllers/thumbnailController.ts']) {
    t(`${f} hands out poster paths`, /poster(Paths|Of)\(/.test(src(f)) && !src(f).includes('/api/stream/thumbnail/'));
  }
  const feFiles = ['components/tape/home/data.ts', 'components/tape/library/data.ts', 'components/tape/edit/sources/BinRow.tsx'];
  t('frontend no longer builds frame URLs from recording ids', feFiles.every((f) => !fs.readFileSync(path.join(ROOT, 'frontend', f), 'utf8').includes('/api/stream/thumbnail/')));
}

async function main(): Promise<void> {
  validator();
  events();
  guard();
  await limits();
  await roles();
  posters();
  process.stdout.write(failed ? `\n${failed} failed\n` : '\nall passed\n');
  process.exit(failed ? 1 : 0);
}

main().catch((error: Error) => {
  process.stdout.write(`FAIL crashed: ${error.stack ?? error.message}\n`);
  process.exit(1);
});
