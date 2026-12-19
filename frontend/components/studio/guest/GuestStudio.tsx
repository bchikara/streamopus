'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useScreenShare } from '@/hooks/useScreenShare';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { useBackstage } from '@/components/studio/backstage/useBackstage';
import { GuestBackstage } from '@/components/studio/backstage/GuestBackstage';
import { RecordingNotice } from '@/components/studio/notice/RecordingNotice';
import { useShowRecordingNotice } from '@/components/studio/notice/useShowRecordingNotice';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { ConsentPrompt } from '@/components/studio/backstage/ConsentPrompt';
import { useStageState } from '@/lib/studio/stageStore';
import { askedToJoin, showConsentPrompt } from '@/lib/studio/consentRules';
import { useGuestRules } from '@/components/studio/GuestRules';
import { StudioSettings } from '@/components/studio/modals/StudioSettings';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import { PlaybackAudio } from '@/components/studio/playback/PlaybackAudio';
import ChatSidebar from '@/components/studio/ChatSidebar';
import { ParticipantAudioControls } from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { StudioPhoneCare } from '@/components/studio/ResumeCamera';
import { StageNotices } from '@/components/studio/StageNotices';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { ParticipantsSidebar } from '@/components/studio/ParticipantsSidebar';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import { useLiveTranscriptCapture } from '@/components/studio/liveTranscript/useLiveTranscript';
import { StudioShortcuts } from '@/components/studio/StudioShortcuts';
import { BTN_PRIMARY, CARD, DIALOG } from '@/components/tape/ui';
import { GuestTopBar } from './GuestTopBar';
import { RecordedAboutYou } from '@/components/studio/RecordSelection';
import { RecordCountdown } from '@/components/studio/RecordCountdown';
import { GuestDock, GuestPanelTabs, type GuestPanel } from './GuestDock';
import { useChatUnread, useReactions, useSpeakers } from './useGuestRoom';
import { ProducersLine, TalkbackChip } from '@/components/studio/producer/ProducerPresence';
import { useStudioActions } from '@/contexts/studioStores';
import { useViewerFeed, useViewerToggle } from './useViewerFeed';
import { ViewerProgram, ViewersSeeLine, ViewerToggle } from './WhatViewersSee';
import { OwnTitleDialog } from './OwnTitle';
import { useCueCards } from '@/components/studio/cue/useCueCards';
import { CueCardLayer } from '@/components/studio/cue/CueCardLayer';
import { GuestPrompter } from '@/components/studio/prompter/GuestPrompter';
import { useInteract } from '@/components/studio/interact/useInteract';
import { InteractPanel } from '@/components/studio/interact/InteractPanel';
import { VoicePanel } from '@/components/studio/voice/VoicePanel';
import { useLiveSoundReporter } from '@/components/studio/voice/useLiveSound';
import { needsMe } from '@/lib/studio/interact';
import { useAttendee, useHandSync } from '@/components/studio/attendee/useAttendee';
import { RehearsalBar } from '@/components/studio/attendee/Rehearsal';
import { createBoardStore, WhiteboardSync, type BoardHandle } from '@/components/studio/whiteboard/useWhiteboard';
import { BoardDocProvider, WhiteboardStage } from '@/components/studio/whiteboard/WhiteboardStage';
import { boardColors } from '@/lib/stage/whiteboardSync';
import { PresenterEntry } from '@/components/studio/presenter/PresenterGrants';

/**
 * The guest's studio (desktop and tablet first, still usable on a phone).
 * Modelled on Riverside's guest view and Google Meet's participant view: a
 * quiet top line that says whether you are recorded or live, the stage as
 * large as the window allows, and one bar at the bottom with only your own
 * controls plus People and Chat. Nothing the host runs (recording, scenes,
 * invites, the show) is mounted here, so a guest can never reach a control
 * that the server would refuse. Host and producer keep views/HostView.
 */

type Session = ReturnType<typeof useHostSession>;

/** Chat one-taps for a guest; show cues ("You're on next") belong to the crew. */
const GUEST_QUICK = ['Can you hear me?', 'Ready when you are', 'Be right back'];

export function GuestStudio({ sessionId }: { sessionId: string }) {
  const session = useHostSession(sessionId, 'guest');
  if (session.error) return <JoinFailed message={session.error} />;
  if (!session.isJoined) {
    return <StudioLoading label="Joining the studio" detail="Setting up your camera and mic" slowHint="Still connecting. Anything you already recorded is kept." />;
  }
  return <GuestRoom sessionId={sessionId} session={session} />;
}

function JoinFailed({ message }: { message: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-6 font-tape text-black">
      <div role="alert" className={`w-full max-w-md p-8 text-center ${DIALOG}`}>
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FFF1EE]"><AlertTriangle className="h-6 w-6 text-[#C42A14]" aria-hidden="true" /></div>
        <p className="mb-1 text-[17px] font-semibold">Couldn&apos;t join the studio</p>
        <p className="mb-6 break-words text-[15px] text-[#4A4E55]">{message}</p>
        <button type="button" onClick={() => window.location.reload()} className={BTN_PRIMARY}>Try again</button>
      </div>
    </div>
  );
}

function useGuestRoom(sessionId: string, s: Session) {
  const router = useRouter();
  const backstage = useBackstage({
    sessionId, socket: s.socket, role: 'guest', user: s.user, participants: s.participants, isRecording: s.isRecording,
    localStream: s.localStream, localMicStream: s.localMicStream, isCameraOn: s.isCameraOn, isMicOn: s.isMicOn,
  });
  const share = useScreenShare({ socket: s.socket, contextStartScreenShare: s.contextStartScreenShare, contextStopScreenShare: s.contextStopScreenShare, showToast: s.showToast });
  const rules = useGuestRules({
    role: 'guest', socket: s.socket, sessionId, me: backstage.me, isMicOn: s.isMicOn, isScreenSharing: s.contextIsScreenSharing,
    toggleMic: s.toggleMic, startScreenShare: share.startScreenShare, stopScreenShare: share.stopScreenShare, notify: (m) => s.showToast('info', m, 5000),
  });
  const [panel, setPanel] = useState<GuestPanel | null>(null);
  const [selfHidden, setSelfHidden] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  const myId = resolveUserId(s.user) || '';
  const unread = useChatUnread(s.socket, panel === 'chat', myId);
  const leaveToHome = () => { s.leaveSession(); router.push('/dashboard'); };
  // The shared whiteboard covers the stage for everyone while the host has it open; guests draw once allowed.
  // Its strokes live in a store read by the board's own components (as in the host's studio, views/useHostView.ts).
  const [boardStore] = useState(createBoardStore);
  const board = useMemo<BoardHandle>(() => ({ store: boardStore, socket: s.socket, sessionId, me: backstage.me, role: 'guest' }), [boardStore, s.socket, sessionId, backstage.me]);
  return {
    backstage, share, rules, panel, setPanel, selfHidden, setSelfHidden, settingsOpen, setSettingsOpen, titleOpen, setTitleOpen, myId, unread, leaveToHome,
    reactions: useReactions(s.socket),
    interact: useInteract(s.socket, sessionId),
    board,
    speakers: useSpeakers(s.localStream),
    togglePanel: (next: GuestPanel) => setPanel((cur) => (cur === next ? null : next)),
    // A guest backstage is in the room but not being recorded.
    recorded: s.isRecording && backstage.place === 'stage',
  };
}

type Room = ReturnType<typeof useGuestRoom>;

function GuestRoom({ sessionId, session: s }: { sessionId: string; session: Session }) {
  const r = useGuestRoom(sessionId, s);
  const attendee = useAttendee({ socket: s.socket, sessionId });
  useHandSync({ socket: s.socket, sessionId, me: r.myId, up: s.hasRaisedHand, toggle: s.toggleRaiseHand, notify: (m) => s.showToast('info', m, 5000) });
  // On stage in a take with the crew's live transcript on: this mic is transcribed for the crew. Nothing is shown here.
  useLiveTranscriptCapture(s.socket, sessionId, s.localMicStream ?? s.localStream, s.isMicOn, s.isRecording && r.backstage.place === 'stage');
  return (
    <BoardDocProvider store={r.board.store}>
    <WhiteboardSync store={r.board.store} socket={s.socket} sessionId={sessionId} />
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <RoomAudio meId={r.myId || null} />
      <PlaybackAudio sessionId={sessionId} role="guest" />
      {/* Same 3-2-1 as the host's, at the same moment; guests cannot cancel it. */}
      <RecordCountdown />
      <GuestTopBar sessionId={sessionId} title={r.backstage.sessionName || 'Studio'} recording={r.recorded} roomRecording={s.isRecording} readDurationMs={s.readRecordingMs} place={r.backstage.place} />
      <RecordedAboutYou meId={r.myId || null} />
      <RehearsalBar rehearsal={attendee.rehearsal} role="guest" />
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 pl-[max(env(safe-area-inset-left),8px)] pr-[max(env(safe-area-inset-right),8px)] sm:pl-[max(env(safe-area-inset-left),20px)] sm:pr-[max(env(safe-area-inset-right),20px)]">
        <GuestStage session={s} room={r} sessionId={sessionId} />
        <GuestPanels session={s} room={r} sessionId={sessionId} />
      </div>
      {/* Producers are never seen or recorded, but guests know who is listening (Descript's "Not recorded").
          Its own line above the dock: over the stage it covered a tile's name tag (audit 2026-12-04 #14). */}
      <ProducersLine participants={s.participants} />
      <GuestDock
        sessionId={sessionId} socket={s.socket} place={r.backstage.place} recording={r.recorded}
        mic={{ on: s.isMicOn, stream: s.localMicStream ?? null, toggle: r.rules.toggleMic }}
        camera={{ on: s.isCameraOn, toggle: s.toggleCamera, stream: s.localStream }}
        share={{ on: s.contextIsScreenSharing, start: () => void r.rules.startScreenShare(), stop: r.share.stopScreenShare }}
        hand={{ up: s.hasRaisedHand, toggle: s.toggleRaiseHand }}
        speakers={r.speakers} onReact={s.sendReaction}
        selfHidden={r.selfHidden} onToggleSelf={() => r.setSelfHidden((v) => !v)} onSettings={() => r.setSettingsOpen(true)} onTitle={() => r.setTitleOpen(true)}
        connection={{ quality: s.connectionQuality, state: s.connectionState, rtt: s.connectionMetrics?.rtt, loss: s.connectionMetrics?.packetLoss }}
        panel={r.panel} onPanel={r.togglePanel} peopleCount={s.participants.size + 1} unread={r.unread} pollWaiting={needsMe(r.interact.view)}
        leave={s.leaveSession} notify={s.showToast}
      />
      <GuestOverlays session={s} room={r} sessionId={sessionId} />
    </div>
    </BoardDocProvider>
  );
}

/** Everyone's voice and shared-screen sound, which the tiles do not play themselves. */
function RoomAudio({ meId }: { meId: string | null }) {
  return (
    <>
      <MediaAudioReceiver />
      <ParticipantAudioControls meId={meId} />
    </>
  );
}

function GuestStage({ session: s, room: r, sessionId }: { session: Session; room: Room; sessionId: string }) {
  const { backstage } = r;
  const showSelf = backstage.place === 'stage' && !r.selfHidden;
  const emptyStage = backstage.onStage.size === 0 && !showSelf;
  // Alone on stage: say who they are waiting for instead of a lone tile with no context (Riverside's "waiting for the host").
  const alone = backstage.place === 'stage' && s.participants.size === 0;
  const { getRoom, watchSceneSources } = useStudioActions();
  const feed = useViewerFeed({ sessionId, room: getRoom(), recording: s.isRecording });
  const viewer = useViewerToggle(feed);
  const rec = useShowRecordingNotice(s.socket, sessionId, s.isRecording);
  const audioOnly = useAudioOnly();
  // Recording consent: asked onto the stage (still backstage), or on stage without a record (backend utils/recordingConsent.ts).
  const state = useStageState();
  const consent = showConsentPrompt(state, r.myId) ? <ConsentPrompt sessionId={sessionId} asked={askedToJoin(state, r.myId)} /> : null;
  return (
    <section aria-label="Stage" className="relative flex min-h-0 min-w-0 flex-1 pb-2">
      <StageNotices />
      <GuestBackstage place={backstage.place} hostName={backstage.hostName} talkingWith={backstage.talk?.name ?? null} localStream={s.localStream} isCameraOn={s.isCameraOn} notice={consent} />
      {backstage.place === 'stage' && consent}
      {/* One notice at a time at the top of the stage (studio leftovers #8): the consent prompt, then the recording notice, then "Viewers see". */}
      <RecordingNotice notice={rec} who={{ role: 'guest', place: backstage.place, kind: 'show', audioOnly }} hidden={consent !== null && backstage.place === 'stage'} />
      <WhiteboardStage handle={r.board} colors={boardColors(backstage.liveScene?.brand?.colors)} title={backstage.sessionName || 'Studio'} />
      {alone && (
        <p role="status" className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-full border-[1.5px] border-black bg-white px-4 py-1.5 text-[13px] font-medium shadow-[0_3px_0_0_#000] max-sm:top-[60px]">
          You&apos;re the first one here. The others will show up as they join.
        </p>
      )}
      {feed.available && <div className="absolute left-2 top-2 z-30"><ViewerToggle on={viewer.on} onToggle={viewer.toggle} /></div>}
      {viewer.on ? (
        <ViewerProgram
          feed={feed} room={getRoom()} getRoom={getRoom} watchSceneSources={watchSceneSources} participants={s.participants}
          me={{ id: r.myId, name: resolveUserName(s.user, 'You'), stream: s.localStream, cameraOn: s.isCameraOn }}
        />
      ) : emptyStage ? (
        <div className={`grid flex-1 place-items-center ${CARD}`}>
          <p className="max-w-xs text-center text-[15px] text-[#4A4E55]">Nobody is on stage yet. The show appears here when it starts.</p>
        </div>
      ) : (
        <ParticipantGrid
          participants={backstage.onStage} showSelf={showSelf} looks={backstage.looks}
          localStream={s.localStream} localScreenStream={s.localScreenStream} user={{ name: resolveUserName(s.user, 'You') }}
          isHost={false} isScreenSharing={s.contextIsScreenSharing} isCameraOn={s.isCameraOn} isMicOn={s.isMicOn} hasRaisedHand={s.hasRaisedHand}
          showInviteCard={false} onHideInviteCard={() => undefined} sessionId={sessionId}
          participantReactions={r.reactions.reactions} onReactionComplete={r.reactions.remove}
        />
      )}
      {backstage.place === 'stage' && !viewer.on && <ViewersSeeLine feed={feed} quiet={rec.showing} />}
      {/* Top right corner. Named presenter by the host ("Can advance slides"): one button to the presenter window while a deck is on air.
          Phones: the round panel tabs share the corner, so the button sits in their flex row, just left of them, whatever their count. */}
      <div className="absolute right-2 top-2 z-30 flex items-center gap-2 sm:right-3 sm:top-3 sm:z-20">
        <PresenterEntry sessionId={sessionId} me={backstage.me} phoneRow />
        <div className="sm:hidden">
          <GuestPanelTabs compact panel={r.panel} onPanel={r.togglePanel} peopleCount={s.participants.size + 1} unread={r.unread} pollWaiting={needsMe(r.interact.view)} />
        </div>
      </div>
    </section>
  );
}

function GuestPanels({ session: s, room: r, sessionId }: { session: Session; room: Room; sessionId: string }) {
  const close = () => r.setPanel(null);
  // Tells the host what this guest's mic chain runs, and drops a voice effect the host no longer allows.
  useLiveSoundReporter(s.socket, sessionId, 'guest');
  // An account-free guest's address is made up (guest-…@guest.cue.invalid): never show it.
  const me = s.user ? { name: s.user.name, email: s.user.provider === 'guest' ? undefined : s.user.email } : null;
  return (
    <>
      <ParticipantsSidebar
        isOpen={r.panel === 'people'} onClose={close} isHost={false} role="guest" user={me}
        isMicOn={s.isMicOn} isCameraOn={s.isCameraOn}
        onInvite={() => undefined}
      />
      <ChatSidebar
        isOpen={r.panel === 'chat'} onClose={close} sessionId={sessionId}
        currentUserId={r.myId} currentUserName={resolveUserName(s.user, 'Guest')} socket={s.socket}
        canSend={r.rules.can.chat} quick={GUEST_QUICK}
      />
      <InteractPanel isOpen={r.panel === 'interact'} onClose={close} interact={r.interact} crew={false} sessionId={sessionId} />
      {r.panel === 'sound' && <VoicePanel isOpen onClose={close} socket={s.socket} sessionId={sessionId} role="guest" me={{ id: r.myId, name: resolveUserName(s.user, 'Guest') }} recording={s.isRecording} />}
    </>
  );
}

function GuestOverlays({ session: s, room: r, sessionId }: { session: Session; room: Room; sessionId: string }) {
  // Cue cards from the host or a producer (studio/cue): shown to this guest only, never on air.
  const cue = useCueCards({ socket: s.socket, sessionId, participants: s.participants, canSend: false });
  return (
    <>
      <StudioSettings isOpen={r.settingsOpen} onClose={() => r.setSettingsOpen(false)} />
      <OwnTitleDialog open={r.titleOpen} onClose={() => r.setTitleOpen(false)} sessionId={sessionId} userId={r.myId || undefined} notify={(m) => s.showToast('success', m, 4000)} />
      <StudioPhoneCare stream={s.localStream} cameraOn={s.isCameraOn} />
      <TalkbackChip me={r.myId} participants={s.participants} />
      <CueCardLayer cue={cue} />
      <GuestPrompter socket={s.socket} sessionId={sessionId} />
      <StudioShortcuts isMicOn={s.isMicOn} toggleMic={r.rules.toggleMic} toggleCamera={s.toggleCamera} toggleRaiseHand={s.toggleRaiseHand} sceneKeys={[]} />
      <HostPresence
        socket={s.socket} sessionId={sessionId} onLeave={s.leaveSession}
        isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} toggleMic={r.rules.toggleMic} toggleCamera={s.toggleCamera}
        notify={(m) => s.showToast('info', m, 5000)}
      />
      <ReconnectingOverlay isVisible={s.isReconnecting} attempt={s.reconnectAttempt} maxAttempts={s.maxRetries} onCancel={r.leaveToHome} />
    </>
  );
}
