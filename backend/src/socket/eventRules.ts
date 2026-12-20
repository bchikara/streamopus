import type { EventRule } from '../utils/socketPayload';

/**
 * The shape and size every studio socket event may have (utils/socketPayload.ts
 * for the rule syntax). An event missing here is dropped by the guard
 * (socket/payloadGuard.ts), and a check (utils/__checks__/socket-payloads.check.ts)
 * fails when a handler is registered without a rule, so a new handler cannot
 * skip validation. Rules name the fields the handlers rely on; deeper checks
 * (actions, ops, drafts) stay in each handler's own parser.
 */

const session: EventRule = { fields: { sessionId: 'id' } };
const bySession = (extra: Record<string, string> = {}, maxBytes?: number): EventRule => ({ fields: { sessionId: 'id', ...extra }, maxBytes });
const KB = 1024;

const media = (extra: Record<string, string> = {}): EventRule => ({
  fields: { sessionId: 'id?', trackId: 'str?:200', filename: 'str?:500', currentTime: 'num?', ...extra },
});

const BREAKOUT_ACTIONS = ['sync', 'setup', 'assign', 'move', 'open', 'visit', 'broadcast', 'bring-back', 'close', 'choose'];
const PROMPTER_EVENTS = ['prompter:sync', 'prompter:share', 'prompter:drive', 'prompter:command', 'prompter:report', 'prompter:script', 'prompter:script-saved'];

export const EVENT_RULES: Record<string, EventRule> = {
  // services/socketService.ts
  'join-user-room': { arg: 'id' },
  // sessionHandlers
  'check-session-state': session,
  'start-session': { arg: 'id' },
  'end-session': { arg: 'id' },
  // recordingHandlers, takeControlHandlers, markerHandlers
  // The take id is the server's (answered in the acknowledgement); a browser never sends one.
  'start-recording': bySession({ recommendedQuality: 'obj?' }),
  'stop-recording': bySession({ recordingId: 'str?:64' }),
  'query-recording-state': session,
  'start-countdown': session,
  'cancel-countdown': session,
  'pause-recording': bySession({ recordingId: 'str?:64' }),
  'resume-recording': bySession({ recordingId: 'str?:64' }),
  'marker:add': bySession({ label: 'str?:1000' }),
  'marker:remove': bySession({ id: 'str:64' }),
  // playbackHandlers (the session may be left out: the socket's own studio)
  'media:play': media({ trackName: 'str?:500', isLooping: 'bool?' }),
  'media:pause': media(),
  'media:seek': media(),
  'media:loop': media(),
  'media:ended': media(),
  'media:stop': { optional: true, fields: { sessionId: 'id?' } },
  'media-stream-started': session,
  'media-stream-stopped': session,
  // audioHandlers
  'update-audio-settings': bySession({ targetUserId: 'str?:64', sourceId: 'str?:200', sourceType: 'str?:40', sourceName: 'str?:200', settings: 'obj' }),
  'request-audio-settings': session,
  // mixHandlers: the live Mixer (utils/programMix.ts)
  'mix:set': bySession({ target: 'str:16', person: 'id?', gain: 'num?', muted: 'bool?' }),
  // recordSelectHandlers: what is recorded of each person, and mix-minus (utils/recordSelection.ts)
  'record:select': bySession({ person: 'id', source: 'str:16', recorded: 'bool' }),
  'mix:minus': bySession({ on: 'bool' }),
  // liveAudioHandlers: live mic processing reports and the voice-effects permission (utils/liveAudio.ts)
  'audio:state': bySession({ report: 'obj' }, 1 * KB),
  'voicefx:allow': bySession({ on: 'bool' }),
  // participantHandlers
  'join-studio': { fields: { studioId: 'id', userName: 'str?:200', email: 'str?:320', deviceInfo: 'obj?', isMicOn: 'bool?', isCameraOn: 'bool?', isScreenSharing: 'bool?' } },
  signal: { fields: { to: 'str:64', type: 'str?:32' }, maxBytes: 64 * KB },
  'browser-close': session,
  'leave-studio': { arg: 'id' },
  // mediaStateHandlers
  'update-layout': bySession({ layout: 'str?:64' }),
  'camera-state-changed': bySession({ isCameraOn: 'bool?' }),
  'mic-state-changed': bySession({ isMicOn: 'bool?' }),
  'raise-hand-changed': bySession({ hasRaisedHand: 'bool?' }),
  'send-reaction': bySession({ emoji: 'str:16' }, 512),
  'screen-share-started': session,
  'screen-share-stopped': session,
  'additional-source-added': bySession({ sourceId: 'str:200', sourceName: 'str?:200', sourceType: 'str?:40' }),
  'additional-source-removed': bySession({ sourceId: 'str:200' }),
  // chatHandlers (message text capped at MAX_MESSAGE there as well)
  'chat-message': bySession({ message: 'str:4000', userName: 'str?:200', type: 'str?:16', emojiUrl: 'str?:2048', stickerUrl: 'str?:2048', timestamp: 'num?' }, 16 * KB),
  'chat-typing-start': session,
  'chat-typing-stop': session,
  'chat-load-messages': bySession({ limit: 'num?' }),
  'chat-delete-message': bySession({ messageId: 'str:64' }),
  // stageHandlers
  'stage:get': session,
  'stage:set': bySession({ userId: 'id', on: 'bool?' }),
  'stage:all-on': session,
  'stage:phone': bySession({ userId: 'id', on: 'bool' }),
  'talk:start': bySession({ userId: 'id' }),
  'talk:end': session,
  'stage:swap': bySession({ a: 'str:64', b: 'str:64' }),
  'stage:look': bySession({ userId: 'id' }),
  'scene:set': bySession({ setupId: 'str?:64', sceneId: 'str?:64' }),
  'slide:set': session,
  // liveSourceHandlers: code typed live (up to 8000 characters, escaped) and the 3D view (utils/liveSources.ts)
  'source:set': bySession({ layerId: 'str:40', patch: 'obj' }, 48 * KB),
  'stage:take-seat': bySession({ userId: 'id?' }),
  'backstage:status': bySession({ status: 'obj' }),
  'upload:status': bySession({}, 16 * KB),
  // moderationHandlers
  'participant:mute': bySession({ userId: 'id', kind: 'str:16' }),
  'participant:ask-unmute': bySession({ userId: 'id' }),
  'guests:set': session,
  'participant:remove': bySession({ userId: 'id' }),
  // talkbackHandlers, nextSceneHandlers, cueHandlers
  'talkback:target': session,
  'talkback:talk': session,
  'scene:next': session,
  'cue:send': bySession({ text: 'str?:1000', clientId: 'str?:128' }),
  'cue:seen': bySession({ id: 'str:64' }),
  // interactHandlers (polls and Q&A; the action itself is parsed by utils/interactState.ts)
  'interact:act': bySession({ action: 'obj', clientId: 'str?:128' }, 16 * KB),
  'interact:get': session,
  // streamChatHandlers (the action is parsed by services/streamChat/actions.ts; reply text capped there)
  'streamchat:watch': session,
  'streamchat:unwatch': session,
  'streamchat:act': bySession({ action: 'obj', clientId: 'str?:128' }, 4 * KB),
  // attendeeHandlers (userId may be null to clear a spotlight or presenter)
  'rehearsal:start': bySession({ userId: 'id?' }),
  'rehearsal:end': bySession({ userId: 'id?' }),
  'hand:lower': bySession({ userId: 'id?' }),
  'hand:bring-on': bySession({ userId: 'id?' }),
  'participants:mute-all': bySession({ userId: 'id?' }),
  'participants:video-off-all': session,
  'spotlight:set': bySession({ userId: 'id?' }),
  'presenter:set': bySession({ userId: 'id?' }),
  // presenterHandlers
  'presenter:watch': session,
  'annotate:ops': bySession({ ops: 'arr?' }, 256 * KB),
  'annotate:get': session,
  'slides:notes:get': session,
  'slides:notes:set': bySession({ index: 'num?' }, 32 * KB),
  // whiteboardHandlers (ops are checked op by op in utils/whiteboardDoc.ts)
  'board:ops': bySession({ ops: 'arr?' }, 256 * KB),
  'board:undo': bySession({ cid: 'str?:64' }),
  'board:redo': bySession({ cid: 'str?:64' }),
  'board:get': session,
  // assistantHandlers (share one's own assistant answer to chat; the text is read from the stored answer)
  'assistant:share': bySession({ askId: 'id' }, 512),
  // editRoomHandlers: presence in the video editor (utils/editPresence.ts cleans the rest)
  'edit:join': { fields: { editId: 'id', since: 'num?' } },
  'edit:leave': { fields: { editId: 'id' } },
  'edit:presence': { fields: { editId: 'id', at: 'num?', from: 'num?', to: 'num?', doing: 'str?:24', panel: 'str?:24' }, maxBytes: 512 },
  // commentWatchHandlers (live comment push: nudges only)
  'comments:watch': { fields: { take: 'id?', edit: 'id?' }, maxBytes: 256 },
  'comments:unwatch': { fields: { take: 'id?', edit: 'id?' }, maxBytes: 256 },
  // audienceHandlers (watch pages of the view-only audience; the socket is bound to one registrant, so no session id)
  'audience:hello': { optional: true, fields: {} },
  'audience:watch': { optional: true, fields: {} },
  'audience:unwatch': { optional: true, fields: {} },
  'audience:chat': { fields: { text: 'str:2000' }, maxBytes: 4 * KB },
  'audience:interact': { fields: { action: 'obj' }, maxBytes: 4 * KB },
  'audience:hand': { fields: { up: 'bool' }, maxBytes: 256 },
  ...Object.fromEntries(BREAKOUT_ACTIONS.map((a) => [`breakout:${a}`, bySession({}, 32 * KB)])),
  ...Object.fromEntries(PROMPTER_EVENTS.map((e) => [e, bySession({}, 16 * KB)])),
};

/** Events with a dynamic name, for the check that every handler has a rule. */
export const DYNAMIC_EVENTS = {
  breakout: BREAKOUT_ACTIONS.map((a) => `breakout:${a}`),
  prompter: PROMPTER_EVENTS,
};
