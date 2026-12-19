'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { StudioShortcuts } from '@/components/studio/StudioShortcuts';
import { savesChoice } from '@/lib/meeting/large/deviceChoice';
import { useScreenShare } from '@/hooks/useScreenShare';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { shouldTranscribe } from '@/lib/meeting/capture';
import { afterEndPath, type VideoInfo } from '@/lib/meeting/afterCall';
import { api } from '@/lib/api';
import { videoOf } from '@/components/tape/library/meetings/data';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import { ParticipantAudioControls } from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { DeviceNotice } from '@/components/studio/DeviceNotice';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { useChatUnread, useReactions, useSpeakers } from '@/components/studio/guest/useGuestRoom';
import { useGuestRules } from '@/components/studio/GuestRules';
import { useLargeRoom } from './large/useLargeRoom';
import { MeetingGallery } from './large/MeetingGallery';
import { LobbyBanner } from './large/LobbyBanner';
import { MeetingFullLine } from './large/MeetingFullLine';
import { ReactionsLayer } from './large/ReactionsLayer';
import { PeoplePanel as RawPeople } from './large/PeoplePanel';
import { useMeeting } from './useMeeting';
import { useMeetingCapture } from './useMeetingCapture';
import { JoinNotice, PauseTranscript, TranscribingChip, TurnOnNotes } from './MeetingNotice';
import { RecordingNotice, useRecordingNotice } from '@/components/studio/notice/RecordingNotice';
import { MeetingDock, tabsFor, type MeetingPanel } from './MeetingDock';
// Each side panel in its own error boundary (components/studio/PanelBoundary.tsx).
import RawChatSidebar from '@/components/studio/ChatSidebar';
import { withPanelBoundary } from '@/components/studio/PanelBoundary';
import { TranscriptPanel as RawTranscript } from './TranscriptPanel';
import { AssistantPanel as RawAssistant } from './AssistantPanel';
import { useAssistant } from './useAssistant';
import { useBreakouts } from '@/components/studio/breakouts/useBreakouts';
import { linesForRoom, peopleHere } from '@/lib/studio/breakouts';
import { MeetingBreakouts, RoomButtons, RoomChip } from './MeetingBreakouts';
import type { StudioParticipant } from '@/contexts/studioTypes';

const ChatSidebar = withPanelBoundary(RawChatSidebar, 'chat');
const PeoplePanel = withPanelBoundary(RawPeople, 'people');
const TranscriptPanel = withPanelBoundary(RawTranscript, 'transcript');
const AssistantPanel = withPanelBoundary(RawAssistant, 'assistant');

/**
 * A meeting (session kind 'meeting', tracker mtg-conversation-mode): people
 * and chat with a live transcript, modelled on Google Meet's transcript and
 * Claude Meetings. Built apart from HostView and GuestStudio so no local
 * recorder, egress or scene is ever mounted.
 *
 * Built for hundreds on video (live-large-meetings, docs/LARGE_MEETINGS.md):
 * everyone is a participant (no stage), people join with the mic and camera
 * they chose in the green room (a big meeting starts those switches off), the
 * last choice is kept for a refresh, the gallery is paged and only what is on screen is received
 * (components/studio/meeting/large). The host's Record makes one composite
 * of the active speaker and the shared screen on the server, never a file
 * per camera.
 *
 * A meeting may start as a plain call (mtg-plain-call, Meet/Zoom/Teams
 * pattern: notes off until the host turns them on): no chip, no join card,
 * no transcript or assistant, nothing about AI; the host's "Turn on notes"
 * then tells everyone at once.
 */

type Session = ReturnType<typeof useHostSession>;
export type MeetingSeat = 'host' | 'producer' | 'guest';
const RECORDING = ['recording'] as const;
const NOTHING = [] as const;

const END_WAIT_MS = 5000;
/** A meeting has no scene hotkeys. */
const NO_SCENE_KEYS: string[] = [];

export function MeetingStudio({ sessionId, role, title }: { sessionId: string; role: MeetingSeat; title: string }) {
  // Everyone joins with the mic and camera they left in the green room (owner decision 2026-12-18;
  // a big meeting's green room starts them off, components/studio/greenroom/useQuietEntry.ts).
  const session = useHostSession(sessionId, role, { meeting: true });
  if (session.error) return <StudioLoading label="Could not join the meeting" detail={session.error} />;
  if (!session.isJoined) return <StudioLoading label="Joining the meeting" detail="Setting up your camera and mic" />;
  return <MeetingRoom sessionId={sessionId} role={role} title={title} session={session} />;
}

function RoomAudio() {
  return (
    <>
      <MediaAudioReceiver />
      <ParticipantAudioControls />
    </>
  );
}

function SidePanels({ sessionId, session: s, panel, onClose, myId }: { sessionId: string; session: Session; panel: MeetingPanel | null; onClose: () => void; myId: string }) {
  return (
    <>
      <ChatSidebar isOpen={panel === 'chat'} onClose={onClose} sessionId={sessionId} currentUserId={myId} currentUserName={resolveUserName(s.user, 'Guest')} socket={s.socket} />
    </>
  );
}

/** A plain call's recording, if it has one: asked once at the end (whoever pressed Record, even before a refresh). Null when it cannot be read. */
async function plainCallVideo(meetingId: string): Promise<VideoInfo | null> {
  if (!meetingId) return null;
  const r = await api.get<unknown>(`/api/meetings/${meetingId}`);
  return r.success ? videoOf((r as { video?: unknown }).video) : null;
}

/**
 * The host ends and lands on what the meeting kept (lib/meeting/afterCall.ts): the notes page for a
 * meeting with notes, the recording's Library page for a recorded plain call, Today for a call that
 * kept nothing (Zoom, Teams and Meet link a call's recording to its player; nothing kept, back home).
 */
function useEndMeeting(sessionId: string, s: Session, meetingId: string, endedId: string | null, notes: boolean) {
  const router = useRouter();
  const [ending, setEnding] = useState(false);
  // The session object is new on every render and leaving re-renders: with it as a dependency the effect
  // left again on each render (Maximum update depth exceeded) and kept restarting the fallback timer.
  const leave = useRef(s.leaveSession);
  leave.current = s.leaveSession;
  const left = useRef(false);
  useEffect(() => {
    if (!ending || left.current) return;
    const go = (id: string) => {
      if (left.current) return;
      left.current = true;
      leave.current();
      if (notes) { router.push(afterEndPath({ notes, meetingId: id, video: null })); return; }
      void plainCallVideo(id).catch(() => null).then((video) => router.push(afterEndPath({ notes, meetingId: id, video })));
    };
    if (endedId) { go(endedId); return; }
    const t = window.setTimeout(() => go(meetingId), END_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [ending, endedId, meetingId, router, notes]);
  return () => { setEnding(true); s.socket?.emit('end-session', sessionId); };
}


/** The live transcript's state for this person: their opt-outs, what the workspace allows, the capture. */
function useTranscript(sessionId: string, s: Session, myId: string) {
  const meeting = useMeeting(sessionId, s.socket);
  const optedOut = meeting.optedOut.includes(myId);
  // The workspace's meeting rules may not transcribe this person or this meeting at all: the mic is then never sent.
  const allowed = meeting.policy ? meeting.policy.you.transcribed : true;
  const active = shouldTranscribe({ joined: meeting.loaded && meeting.policy !== null, ended: meeting.endedId !== null, paused: meeting.paused || !meeting.notesOn, optedOut: optedOut || !allowed, micOn: s.isMicOn, hasMic: Boolean(s.localMicStream ?? s.localStream) });
  const trouble = useMeetingCapture(sessionId, s.localMicStream ?? s.localStream, active);
  const people = useMemo(() => [
    { userId: myId, name: resolveUserName(s.user, 'You'), optedOut },
    ...Array.from(s.participants.values()).map((p) => ({ userId: p.userId, name: p.userName, optedOut: meeting.optedOut.includes(p.userId) })),
  ], [myId, s.user, s.participants, optedOut, meeting.optedOut]);
  const save = (p: Promise<boolean>) => { void p.then((ok) => { if (!ok) s.showToast('error', 'Could not save that. Try again.'); }); };
  return {
    meeting, optedOut, allowed, trouble, people,
    unremembered: meeting.unremembered.includes(myId),
    setOptOut: (v: boolean) => save(meeting.setOptOut(v)),
    setRemembered: (v: boolean) => save(meeting.setRemembered(v)),
  };
}

/**
 * A refresh or a rejoin skips the green room (the tab remembers it went in), so it joins with the saved
 * mic and camera choice. Saved only for a choice (lib/meeting/large/deviceChoice.ts): the person's own
 * press of the dock button or its shortcut (`chose`), or the host's mute (`host-mute-request`), once the
 * device really changed. Leaving, a reload or a dropped
 * connection unpublishes everything and flips the flags off; those changes are never a choice, so they
 * are never saved (merge test 2026-12-18: saving every change made a reload come back muted).
 */
function useKeepDeviceChoice(s: Session, sessionId: string) {
  const { updateSettings } = useMediaSettings();
  const update = useRef(updateSettings);
  update.current = updateSettings;
  const intent = useRef<{ mic: number; camera: number }>({ mic: 0, camera: 0 });
  const leaving = useRef(false);
  useEffect(() => {
    const away = () => { leaving.current = true; };
    window.addEventListener('pagehide', away);
    window.addEventListener('beforeunload', away);
    return () => { window.removeEventListener('pagehide', away); window.removeEventListener('beforeunload', away); };
  }, []);
  useEffect(() => {
    const { socket } = s;
    if (!socket) return;
    const onMute = (e: { sessionId: string; kind: 'mic' | 'camera' }) => { if (e?.sessionId === sessionId) intent.current[e.kind] = Date.now(); };
    socket.on('host-mute-request', onMute);
    return () => { socket.off('host-mute-request', onMute); };
  }, [s.socket, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps -- only the socket matters
  const save = (key: 'mic' | 'camera', on: boolean) => {
    if (!savesChoice({ choseAt: intent.current[key], now: Date.now(), leaving: leaving.current })) return;
    intent.current[key] = 0;
    update.current(key === 'mic' ? { microphoneEnabled: on } : { cameraEnabled: on });
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => { saveRef.current('mic', s.isMicOn); }, [s.isMicOn]);
  useEffect(() => { saveRef.current('camera', s.isCameraOn); }, [s.isCameraOn]);
  return useCallback((key: 'mic' | 'camera') => { intent.current[key] = Date.now(); }, []);
}

function useRoomControls(sessionId: string, role: MeetingSeat, s: Session, myId: string, participants: Map<string, StudioParticipant>) {
  const chose = useKeepDeviceChoice(s, sessionId);
  const { showToast } = s;
  const notify = useCallback((m: string) => showToast('info', m, 5000), [showToast]);
  const share = useScreenShare({ socket: s.socket, contextStartScreenShare: s.contextStartScreenShare, contextStopScreenShare: s.contextStopScreenShare, showToast: s.showToast });
  // Guests follow the host's rules for unmuting and sharing (components/studio/GuestRules.tsx).
  const rules = useGuestRules({
    role, socket: s.socket, sessionId, me: myId, isMicOn: s.isMicOn, isScreenSharing: s.contextIsScreenSharing,
    toggleMic: s.toggleMic, startScreenShare: share.startScreenShare, stopScreenShare: share.stopScreenShare, notify,
  });
  const large = useLargeRoom({
    sessionId, socket: s.socket, participants, localScreen: s.localScreenStream ?? null, notify,
    me: { id: myId, name: resolveUserName(s.user, 'You'), stream: s.localStream, cameraOn: s.isCameraOn, micOn: s.isMicOn, role },
  });
  // The dock and the keyboard shortcuts (M, V, Space to talk) press the same way, so both count as a choice.
  const pressMic = () => { chose('mic'); rules.toggleMic(); };
  const pressCamera = () => { chose('camera'); s.toggleCamera(); };
  return { notify, share, rules, large, pressMic, pressCamera };
}

/** The top bar: the title, the transcript chip (only once notes are on, or while recording), and the host's notes controls. */
function MeetingHeader({ title, t, runs, assistantOn, recording, locked, children }: { title: string; t: ReturnType<typeof useTranscript>; runs: boolean; assistantOn: boolean; recording: boolean; locked: boolean; children?: ReactNode }) {
  const { meeting } = t;
  const notes = meeting.notesOn;
  const allowed = meeting.policy?.transcribe ?? true;
  return (
    <header className="relative z-20 flex flex-wrap items-center gap-3 px-3 pb-2 pt-3 sm:px-5">
      <h1 className="min-w-0 truncate font-tape-display text-[20px] font-medium">{title || 'Meeting'}</h1>
      {(notes || recording) && <TranscribingChip paused={meeting.paused} optedOut={t.optedOut} policy={meeting.policy} assistantOn={assistantOn} recording={recording} />}
      {runs && notes && allowed && <PauseTranscript paused={meeting.paused} onToggle={() => void meeting.setPaused(!meeting.paused)} />}
      {runs && !notes && meeting.loaded && meeting.policy !== null && allowed && <TurnOnNotes onTurnOn={meeting.turnOnNotes} />}
      {children}
      {locked && <span className="rounded-full border-[1.5px] border-black px-2.5 py-0.5 text-[12px] font-medium" data-testid="meeting-locked">Locked</span>}
    </header>
  );
}

/**
 * Breakout rooms (MeetingBreakouts.tsx): the server's view, the room this tab follows, and what the
 * room shows: in a breakout room its people and its transcript lines, in the main room everyone not away.
 */
function useRooms(sessionId: string, s: Session) {
  const b = useBreakouts(sessionId);
  const [panel, setPanel] = useState(false);
  const participants = useMemo(() => peopleHere(s.participants, b.view), [s.participants, b.view]);
  return { b, panel, setPanel, participants };
}

function MeetingRoom({ sessionId, role, title, session: s }: { sessionId: string; role: MeetingSeat; title: string; session: Session }) {
  const myId = resolveUserId(s.user) || '';
  const rooms = useRooms(sessionId, s);
  const t = useTranscript(sessionId, s, myId);
  const { meeting } = t;
  const notes = meeting.notesOn;
  const [picked, setPanel] = useState<MeetingPanel | null>('transcript');
  // A plain call has no transcript or assistant panel; it opens once notes are on.
  const panel = picked && tabsFor(notes).includes(picked) ? picked : null;
  const unread = useChatUnread(s.socket, panel === 'chat', myId);
  const reactions = useReactions(s.socket);
  const speakers = useSpeakers(s.localStream);
  const end = useEndMeeting(sessionId, s, meeting.id, meeting.endedId, notes);
  const runs = role === 'host' || role === 'producer';
  const assistant = useAssistant(sessionId, s.socket, { on: s.isMicOn, toggle: s.toggleMic, deviceId: (s.localMicStream ?? s.localStream)?.getAudioTracks()[0]?.getSettings().deviceId });
  const { notify, share, rules, large: L, pressMic, pressCamera } = useRoomControls(sessionId, role, s, myId, rooms.participants);
  const lines = useMemo(() => linesForRoom(meeting.lines, rooms.b.view), [meeting.lines, rooms.b.view]);
  const close = () => setPanel(null);
  // Recording the meeting: everyone, late joiners included, gets the banner from the room's state (the server's), after the join card.
  const rec = useRecordingNotice(L.room.room.recording ? RECORDING : NOTHING);
  const [joinOpen, setJoinOpen] = useState(false);
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <RoomAudio />
      <StudioShortcuts isMicOn={s.isMicOn} toggleMic={pressMic} toggleCamera={pressCamera} toggleRaiseHand={s.toggleRaiseHand} sceneKeys={NO_SCENE_KEYS} />
      <MeetingHeader title={title} t={t} runs={runs} assistantOn={assistant.loaded && assistant.settings.enabled} recording={L.room.room.recording} locked={L.room.room.locked}>
        <RoomChip view={rooms.b.view} now={rooms.b.now} />
        {runs && <RoomButtons b={rooms.b} myId={myId} onPanel={() => rooms.setPanel(true)} />}
      </MeetingHeader>
      {runs && <div className="relative z-30 px-3"><LobbyBanner room={L.room} onView={() => setPanel('people')} notify={notify} /><MeetingFullLine socket={s.socket} sessionId={sessionId} /></div>}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-2 sm:px-5">
        <section aria-label="People" className="relative flex min-h-0 min-w-0 flex-1 pb-2">
          {notes && <JoinNotice meetingId={meeting.id} optedOut={t.optedOut} onOptOut={t.setOptOut} policy={meeting.policy} unremembered={t.unremembered} onRemember={t.setRemembered} onOpenChange={setJoinOpen} />}
          <RecordingNotice notice={rec} who={{ role, place: null, kind: 'meeting' }} hidden={joinOpen} />
          <MeetingGallery inRoom={Boolean(rooms.b.view?.myRoomId)} media={L.media} person={L.person} me={myId} handOf={L.handOf} screenStream={L.screenStream} screenName={L.screenName}
            noteOf={(id) => (notes && meeting.optedOut.includes(id) ? 'Not transcribed' : null)} />
          <ReactionsLayer reactions={reactions.reactions} nameOf={L.nameOfSocket} />
        </section>
        <TranscriptPanel isOpen={panel === 'transcript'} onClose={close} lines={lines} paused={meeting.paused} people={t.people} trouble={t.trouble} failed={meeting.failed} />
        <AssistantPanel isOpen={panel === 'assistant'} onClose={close} runs={runs} assistant={assistant} meetingId={meeting.id} sessionId={sessionId} />
        <PeoplePanel isOpen={panel === 'people'} onClose={close} me={myId} runs={runs} people={L.people} hands={L.hands} spotlight={L.spotlight} room={L.room} actions={L.actions}
          guestRules={{ rules: rules.rules, onChange: rules.setRule }} />
        <SidePanels sessionId={sessionId} session={s} panel={panel} onClose={close} myId={myId} />
      </div>
      <MeetingDock
        isHost={role === 'host'}
        mic={{ on: s.isMicOn, stream: s.localMicStream ?? null, toggle: pressMic }}
        camera={{ on: s.isCameraOn, toggle: pressCamera }}
        share={{ on: s.contextIsScreenSharing, start: () => void rules.startScreenShare(), stop: share.stopScreenShare }}
        hand={{ up: s.hasRaisedHand, toggle: s.toggleRaiseHand }}
        speakers={speakers} notes={notes} transcribed={{ on: !t.optedOut && t.allowed, toggle: () => { if (t.allowed) t.setOptOut(!t.optedOut); } }}
        connection={{ quality: s.connectionQuality, state: s.connectionState, rtt: s.connectionMetrics?.rtt, loss: s.connectionMetrics?.packetLoss }}
        panel={panel} onPanel={(p) => setPanel((cur) => (cur === p ? null : p))} peopleCount={L.people.length} unread={unread}
        onLeave={s.leaveSession} onEnd={end} onReact={s.sendReaction}
      />
      <MeetingBreakouts b={rooms.b} crew={runs} myId={myId} panel={rooms.panel} onClosePanel={() => rooms.setPanel(false)} />
      <RoomOverlays sessionId={sessionId} role={role} session={s} />
    </div>
  );
}

function RoomOverlays({ sessionId, role, session: s }: { sessionId: string; role: MeetingSeat; session: Session }) {
  return (
    <>
      <DeviceNotice />
      {/* Guests see the host's end or absence the way the studio shows it. */}
      {role !== 'host' && <HostPresence socket={s.socket} sessionId={sessionId} onLeave={s.leaveSession} isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} toggleMic={s.toggleMic} toggleCamera={s.toggleCamera} notify={(m) => s.showToast('info', m, 5000)} />}
      <ReconnectingOverlay isVisible={s.isReconnecting} attempt={s.reconnectAttempt} maxAttempts={s.maxRetries} onCancel={s.leaveSession} />
    </>
  );
}
