'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useScriptTeleprompter } from '@/hooks/useScriptTeleprompter';
import { useScreenShare } from '@/hooks/useScreenShare';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import InvitePeopleModal from '@/components/studio/modals/InvitePeopleModal';
import { useBackstage } from '@/components/studio/backstage/useBackstage';
import { BackstageStrip } from '@/components/studio/backstage/BackstageStrip';
import { GuestBackstage } from '@/components/studio/backstage/GuestBackstage';
import { RecordingStartsNotice } from '@/components/studio/backstage/RecordingStartsNotice';
import { StreamPreviewPanel } from '@/components/stage/StreamPreviewPanel';
import { SceneHotkeys, SceneList } from '@/components/stage/SceneStrip';
import { ProgramStage } from '@/components/stage/ProgramStage';
import { SlideControls } from '@/components/stage/SlideControls';
import { StudioSettings } from '@/components/studio/modals/StudioSettings';
import LiveStreamPanel from '@/components/studio/modals/LiveStreamPanel';
import { useGoLiveRequest } from '@/components/studio/backstage/useGoLiveRequest';
import { MediaSidebar } from '@/components/studio/sidebars';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import Teleprompter from '@/components/studio/Teleprompter';
import ChatSidebar from '@/components/studio/ChatSidebar';
import ParticipantAudioControl from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { useGuestRules } from '@/components/studio/GuestRules';
import { DeviceNotice } from '@/components/studio/DeviceNotice';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { ErrorRecoveryModal } from '@/components/studio/modals/ErrorRecoveryModal';
import { ParticipantsSidebar } from '@/components/studio/ParticipantsSidebar';
import { StudioControlBar } from '@/components/studio/StudioControlBar';
import { StudioTopBar } from '@/components/studio/StudioTopBar';
import { ScriptEditorPanel } from '@/components/studio/ScriptEditorPanel';
import { SidebarIconRail, type StudioPanel } from '@/components/studio/SidebarIconRail';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSceneSources } from '@/components/studio/backstage/useSceneSources';
import { isHoldingScene } from '@/components/studio/modals/GoLiveChecks';
import { listSpeakers, setSpeakerOutput } from '@/lib/media/speaker';
import '../../../app/studio/script-editor.css';
import { StudioShortcuts, useMarks } from '@/components/studio/StudioShortcuts';
import { ShowPanel } from '@/components/studio/show/ShowPanel';
import { useStudioShow } from '@/components/studio/show/useStudioShow';
import { SHOW_KEY_ROWS, useShowKeys } from '@/components/studio/show/useShowKeys';
import { useShowScene } from '@/lib/stage/useShow';

/** Matches cue/Modal's exit transition (see components/cue/overlay.ts). Used to
 *  defer state teardown that would otherwise unmount a modal mid-animation. */
const MODAL_EXIT_MS = 250;

interface HostViewProps {
  sessionId: string;
  role?: 'host' | 'guest' | 'producer';
}

export default function HostView({ sessionId, role = 'host' }: HostViewProps) {
  const isHost = role === 'host';
  // Producers run the show with the host: record, invite, manage the room.
  // Going live and ending the session for everyone stay with the host.
  const canRun = role !== 'guest';
  const router = useRouter();

  // Hide-self-view (Jitsi #8477, 25 reactions: a top 'Zoom fatigue' fix). You stay on stage for everyone else.
  const [selfViewHidden, setSelfViewHidden] = useState(false);
  // Program (the on-air scene, as viewers see it) or People (the plain grid).
  const [stageView, setStageView] = useState<'program' | 'people'>('program');
  const session = useHostSession(sessionId, role);
  const {
    user, isJoined, error, joinRequests,
    isRecording, recordingDuration, isRecordingTransitioning,
    handleStartRecording, handleStopRecording,
    handleApproveJoinRequest, handleRejectJoinRequest,
    participants, localStream, localMicStream, localScreenStream, isCameraOn, isMicOn, hasRaisedHand,
    contextIsScreenSharing, toggleCamera, toggleMic: rawToggleMic, toggleRaiseHand, sendReaction,
    contextStartScreenShare, contextStopScreenShare,
    isReconnecting, reconnectAttempt, maxRetries,
    connectionState, connectionQuality, connectionMetrics,
    socket, showToast, leaveSession,
    showErrorRecovery, setShowErrorRecovery,
    currentError, setCurrentError, errorRetryAction, setErrorRetryAction,
  } = session;

  const backstage = useBackstage({
    sessionId, socket, role, user, participants, isRecording,
    localStream, localMicStream, isCameraOn, isMicOn,
  });
  const sessionName = backstage.sessionName || 'Studio';
  // The host's own scene sources (webcams, mics, a screen) go into the stream while they are on stage.
  const { getRoom } = useResilientStudio();
  const [studioOn, setStudioOn] = useState(false);
  const [nextScene, setNextScene] = useState<string | null>(null);
  const studio = { on: studioOn, toggle: () => { setStudioOn((v) => !v); setNextScene(null); }, next: nextScene, setNext: setNextScene };
  // The call camera's device, remembered while it is off so the scene can turn the same camera off.
  const callCamDevice = useRef<string | null>(null);
  const camDev = localStream?.getVideoTracks()[0]?.getSettings().deviceId;
  if (camDev) callCamDevice.current = camDev;
  const sceneSources = useSceneSources({ getRoom, scene: backstage.liveScene?.active ?? null, enabled: role === 'host' && isJoined && backstage.place === 'stage', cameraOffDevice: isCameraOn ? null : callCamDevice.current });
  // The live show (Show panel): drawn over the on-air scene here and on the stream, never saved into it.
  const showCtl = useStudioShow({ sessionId, room: isJoined ? getRoom() : null, notify: (m) => showToast('warning', m, 4000) });
  const onAirScene = useShowScene(backstage.liveScene?.active ?? null, showCtl.show, showCtl.offset, showCtl.moment);
  const sceneKeys = canRun ? (backstage.liveScene?.scenes ?? []).flatMap((x) => (x.hotkey ? [x.hotkey.toLowerCase()] : [])) : [];
  useShowKeys({ enabled: canRun && isJoined, show: showCtl.show, sceneKeys, run: showCtl.run });
  // A guest backstage is in the room but not being recorded.
  const beingRecorded = canRun ? isRecording : isRecording && backstage.place === 'stage';

  const marks = useMarks({ socket, sessionId, isRecording, canRun, userId: user?.id, notify: (t, m) => showToast(t, m, 3000) });
  const script = useScriptTeleprompter(sessionId);
  const {
    showScriptMenu, setShowScriptMenu,
    showScriptEditor, setShowScriptEditor,
    showTeleprompter, setShowTeleprompter,
    scriptContent, currentFontSize,
    scriptEditorRef,
    handleScriptChange, handleOpenTeleprompter, handleCloseTeleprompter,
    applyFormat, increaseFontSize, decreaseFontSize,
  } = script;

  const { showShareMenu, setShowShareMenu, startScreenShare: rawStartScreenShare, stopScreenShare } = useScreenShare({
    socket,
    contextStartScreenShare,
    contextStopScreenShare,
    showToast,
  });

  const isScreenSharing = contextIsScreenSharing;
  const guestRules = useGuestRules({ role, socket, sessionId, me: backstage.me, isMicOn, isScreenSharing, toggleMic: rawToggleMic, startScreenShare: rawStartScreenShare, stopScreenShare, notify: (m) => showToast('info', m, 5000) });
  const { toggleMic, startScreenShare } = guestRules;

  // Modal states
  const [showInvitePeople, setShowInvitePeople] = useState(false);
  const [showStudioSettings, setShowStudioSettings] = useState(false);
  const [showLiveStreamPanel, setShowLiveStreamPanel] = useState(false);
  const requestedSetup = useGoLiveRequest({ socket, isHost, hostId: backstage.hostId, liveSetupId: backstage.liveScene?.setupId, sessionId, onOpenGoLive: () => setShowLiveStreamPanel(true) });
  const [showInviteCard, setShowInviteCard] = useState(true);
  // One panel slot on the right: opening one closes the other.
  const [panel, setPanel] = useState<StudioPanel | null>(null);
  const togglePanel = (next: StudioPanel) => { setShowScriptEditor(false); setPanel((cur) => (cur === next ? null : next)); };
  useEffect(() => { if (showScriptEditor) setPanel(null); }, [showScriptEditor]);
  const closePanel = () => setPanel(null);


  // Element sidebar states

  // Session state

  // Speaker selection state
  const [showSpeakerMenu, setShowSpeakerMenu] = useState(false);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>('default');

  // Reaction picker state
  const [showReactionPicker, setShowReactionPicker] = useState(false);

  // Reaction state - map of participantId -> array of active reactions
  const [participantReactions, setParticipantReactions] = useState<Map<string, Array<{ id: string; emoji: string; timestamp: number }>>>(new Map());

  // Pin state
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [, setCarouselPage] = useState(0);

  // Reset carousel page when pinned participant changes
  useEffect(() => {
    setCarouselPage(0);
  }, [pinnedParticipantId]);

  // Reset invite card when participants join
  useEffect(() => {
    if (participants.size > 0) {
      setShowInviteCard(true);
    }
  }, [participants.size]);

  // Speakers this browser can switch to; listed again once media is running, when labels and ids exist.
  useEffect(() => {
    const load = () => void listSpeakers().then(setAudioOutputDevices);
    load();
    navigator.mediaDevices.addEventListener('devicechange', load);
    return () => navigator.mediaDevices.removeEventListener('devicechange', load);
  }, [localStream]);

  // Listen for reactions from all participants
  useEffect(() => {
    if (!socket) return;
    const MAX_REACTIONS_PER_PARTICIPANT = 15;
    const handleReaction = (data: { socketId: string; emoji: string }) => {
      const participantId = data.socketId === socket.id ? 'local' : data.socketId;
      const reactionId = `${Date.now()}-${Math.random()}`;
      const newReaction = { id: reactionId, emoji: data.emoji, timestamp: Date.now() };
      setParticipantReactions((prev) => {
        const updated = new Map(prev);
        const existing = updated.get(participantId) || [];
        const limitedReactions = existing.length >= MAX_REACTIONS_PER_PARTICIPANT
          ? existing.slice(-(MAX_REACTIONS_PER_PARTICIPANT - 1))
          : existing;
        updated.set(participantId, [...limitedReactions, newReaction]);
        return updated;
      });
      setTimeout(() => {
        setParticipantReactions((prev) => {
          const updated = new Map(prev);
          const reactions = updated.get(participantId) || [];
          updated.set(participantId, reactions.filter(r => r.id !== reactionId));
          return updated;
        });
      }, 21000);
    };
    socket.on('participant-reaction', handleReaction);
    return () => { socket.off('participant-reaction', handleReaction); };
  }, [socket]);

  const handleSelectSpeaker = async (deviceId: string) => {
    setSelectedSpeaker(deviceId);
    // Voices play from <audio> elements; this covers those and any that mount later.
    await setSpeakerOutput(deviceId);
    setShowSpeakerMenu(false);
  };



  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white px-6 text-black">
        <div className="w-full max-w-md rounded-[24px] border-2 border-black bg-white p-8 text-center shadow-[0_6px_0_0_#000]">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FFF1EE]">
            <AlertTriangle className="h-6 w-6 text-[#C42A14]" />
          </div>
          <p className="mb-1 text-[17px] font-semibold">Couldn&apos;t join the studio</p>
          <p className="mb-6 text-[15px] text-[#4A4E55] break-words">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="rounded-full border-2 border-black bg-[#C7F000] px-6 py-2.5 text-[15px] font-semibold shadow-[0_4px_0_0_#000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!isJoined) {
    return (
      <StudioLoading
        label="Joining the studio"
        detail="Setting up your camera and mic"
        slowHint="Still connecting. Anything you already recorded is kept."
      />
    );
  }


  return (
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <MediaAudioReceiver />

      {Array.from(participants.values()).map((p) => (
        <ParticipantAudioControl
          key={`audio-camera-${p.userId}`}
          sourceId={`${p.userId}-camera`}
          stream={p.stream}
          isMicOn={p.isMicOn}
        />
      ))}
      {Array.from(participants.values())
        .filter((p) => p.isScreenSharing && p.screenStream)
        .map((p) => (
          <ParticipantAudioControl
            key={`audio-screen-${p.userId}`}
            sourceId={`${p.userId}-screen`}
            stream={p.screenStream}
          />
        ))}


      {canRun && <SceneHotkeys scene={backstage.liveScene} socket={socket} sessionId={sessionId} studio={studio} />}

      <StudioTopBar
        holdingScene={isHoldingScene(backstage.liveScene?.active?.name) ? backstage.liveScene?.active?.name : undefined}
        sessionId={sessionId}
        title={sessionName}
        isHost={isHost}
        canRun={canRun}
        roomRecording={beingRecorded}
        recordingDurationMs={recordingDuration}
        onSettings={() => setShowStudioSettings(true)}
        onInvite={() => setShowInvitePeople(true)}
        onLiveStream={() => setShowLiveStreamPanel(true)}
      />

      {/* Stage, then the open panel (docked, nothing covered), then the rail. Phones stack the rail
          above the stage; landscape phones keep clear of the notch (safe-area insets). */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-2 pb-2 max-sm:flex-col max-sm:gap-1.5 sm:pb-4 sm:pl-[max(env(safe-area-inset-left),16px)] sm:pr-[max(env(safe-area-inset-right),12px)] [@media(max-height:480px)]:pb-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">

          {/* Video Area */}
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 relative flex items-center justify-center px-0 pb-3 min-h-0">
              <div className={`relative w-full h-full max-w-full max-h-full mx-auto transition-all duration-300`}>
                <GuestBackstage
                  place={role === 'guest' ? backstage.place : null}
                  hostName={backstage.hostName}
                  talkingWith={role === 'guest' ? backstage.talk?.name ?? null : null}
                  localStream={localStream}
                  isCameraOn={isCameraOn}
                  upload={backstage.upload}
                />
                <RecordingStartsNotice isRecording={isRecording} place={backstage.place} />
                {backstage.talk?.mine && (
                  <div role="status" className="absolute left-1/2 top-4 z-20 flex w-max max-w-[calc(100%-24px)] max-sm:top-16 -translate-x-1/2 items-center gap-3 rounded-full border-2 border-black bg-[#C7F000] py-1.5 pl-4 pr-1.5 text-sm font-semibold text-black shadow-[0_3px_0_0_#000]">
                    Talking privately with {backstage.talk.name}
                    <button type="button" onClick={backstage.endTalk} className="shrink-0 rounded-full bg-black px-3 py-1 text-xs font-semibold text-white max-sm:py-2">End talk</button>
                  </div>
                )}
                {/* Off-air editing (OBS Studio Mode): edits to the scene on air wait here until sent. */}
                {canRun && backstage.liveScene?.pending && (
                  <div role="status" className="absolute left-1/2 top-3 z-30 flex w-max max-w-[92%] max-sm:top-16 -translate-x-1/2 flex-wrap items-center gap-3 rounded-full border-2 border-black bg-white py-1.5 pl-4 pr-1.5 text-[13px] text-black shadow-[0_3px_0_0_#000]">
                    <span className="min-w-0">You changed <b>{backstage.liveScene.active.name}</b> while on air. Viewers still see the earlier version.</span>
                    <button type="button" onClick={() => socket?.emit('scene:publish', { sessionId })} className="shrink-0 rounded-full border-2 border-black bg-[#C7F000] px-3 py-1 text-[13px] font-semibold max-sm:py-2">Send to air</button>
                  </div>
                )}
                {canRun && backstage.liveScene?.active && (
                  <div role="radiogroup" aria-label="Stage shows" className="absolute left-3 top-3 z-20 flex rounded-full border-[1.5px] border-black bg-white p-0.5">
                    {([['program', 'Program'], ['people', 'People']] as const).map(([v, label]) => (
                      <button key={v} type="button" role="radio" aria-checked={stageView === v} onClick={() => setStageView(v)}
                        title={v === 'program' ? 'What viewers see: the on-air scene' : 'Everyone on stage as tiles, to manage people'}
                        className={`rounded-full px-3 py-1 text-[12px] font-semibold transition-colors max-sm:min-h-11 max-sm:px-4 max-sm:text-[13px] ${stageView === v ? 'bg-black text-white' : 'text-[#4A4E55] hover:text-black'}`}>{label}</button>
                    ))}
                  </div>
                )}
                {canRun && stageView === 'program' && backstage.liveScene?.active && <SlideControls scene={backstage.liveScene.active} onSet={(layerId, index) => socket?.emit('slide:set', { sessionId, layerId, index })} />}
                {canRun && stageView === 'program' && backstage.liveScene?.active ? (
                  <ProgramStage
                    scene={onAirScene ?? backstage.liveScene.active}
                    brand={backstage.liveScene.brand}
                    sources={sceneSources.streams}
                    failed={sceneSources.failed}
                    cameraOffDevice={isCameraOn ? null : callCamDevice.current}
                    onStage={backstage.onStage}
                    stageOrder={backstage.stageOrder}
                    looks={backstage.looks}
                    me={{ id: backstage.me, name: user?.name || 'Host', stream: localStream, cameraOn: isCameraOn, onStage: backstage.place === 'stage' }}
                    hostId={backstage.hostId}
                  />
                ) : (
                  <ParticipantGrid
                    participants={backstage.onStage}
                    showSelf={backstage.place === 'stage' && !selfViewHidden}
                    renderTileActions={backstage.renderTileActions}
                    looks={backstage.looks}
                    localStream={localStream}
                    localScreenStream={localScreenStream}
                    user={user}
                    isHost={canRun}
                    isScreenSharing={isScreenSharing}
                    isCameraOn={isCameraOn}
                    isMicOn={isMicOn}
                    hasRaisedHand={hasRaisedHand}
                    showInviteCard={showInviteCard && participants.size === 0}
                    participantReactions={participantReactions}
                    onReactionComplete={(participantId, reactionId) => {
                      setParticipantReactions((prev) => {
                        const updated = new Map(prev);
                        const existing = updated.get(participantId) || [];
                        updated.set(participantId, existing.filter(r => r.id !== reactionId));
                        return updated;
                      });
                    }}
                    onHideInviteCard={() => setShowInviteCard(false)}
                    sessionId={sessionId}
                  />
                )}
                <Teleprompter
                  isOpen={showTeleprompter}
                  onClose={handleCloseTeleprompter}
                  scriptContent={scriptContent}
                  onEdit={() => { handleCloseTeleprompter(); setShowScriptEditor(true); }}
                />
              </div>
            </div>

            {canRun && (
              <BackstageStrip
                sessionId={sessionId}
                socket={socket}
                me={backstage.me}
                isHost={isHost}
                roomRecording={isRecording}
                participants={participants}
                crew={backstage.crew}
                invitees={backstage.invitees}
                onInvite={() => setShowInvitePeople(true)}
              />
            )}

            <StudioControlBar
              isHost={isHost}
              canRecord={canRun}
              sessionId={sessionId}
              isRecording={beingRecorded}
              isRecordingTransitioning={isRecordingTransitioning}
              recordingDuration={recordingDuration}
              micStream={localMicStream}
              selfViewHidden={selfViewHidden}
              onToggleSelfView={() => setSelfViewHidden((v) => !v)}
              onStartRecording={handleStartRecording}
              onStopRecording={handleStopRecording}
              onMark={canRun ? marks.mark : undefined}
              markCount={marks.count}
              isMicOn={isMicOn}
              isCameraOn={isCameraOn}
              hasRaisedHand={hasRaisedHand}
              onToggleMic={toggleMic}
              onToggleCamera={toggleCamera}
              onToggleRaiseHand={toggleRaiseHand}
              showSpeakerMenu={showSpeakerMenu}
              setShowSpeakerMenu={setShowSpeakerMenu}
              audioOutputDevices={audioOutputDevices}
              selectedSpeaker={selectedSpeaker}
              onSelectSpeaker={handleSelectSpeaker}
              showReactionPicker={showReactionPicker}
              setShowReactionPicker={setShowReactionPicker}
              onSendReaction={sendReaction}
              showScriptMenu={showScriptMenu}
              setShowScriptMenu={setShowScriptMenu}
              showScriptEditor={showScriptEditor}
              setShowScriptEditor={setShowScriptEditor}
              showTeleprompter={showTeleprompter}
              setShowTeleprompter={setShowTeleprompter}
              onOpenTeleprompter={() => handleOpenTeleprompter(setPinnedParticipantId, setCarouselPage)}
              isScreenSharing={isScreenSharing}
              showShareMenu={showShareMenu}
              setShowShareMenu={setShowShareMenu}
              onStartScreenShare={startScreenShare}
              onStopScreenShare={stopScreenShare}
              onShowToast={showToast}
              connectionQuality={connectionQuality}
              connectionState={connectionState}
              connectionMetrics={connectionMetrics}
              socket={socket}
              leaveSession={leaveSession}
            />
          </div>
        </div>

      <ScriptEditorPanel
        open={showScriptEditor}
        onClose={() => setShowScriptEditor(false)}
        scriptEditorRef={scriptEditorRef}
        currentFontSize={currentFontSize}
        onScriptChange={handleScriptChange}
        onDecreaseFontSize={decreaseFontSize}
        onIncreaseFontSize={increaseFontSize}
        onApplyFormat={applyFormat}
        onOpenTeleprompter={() => handleOpenTeleprompter(setPinnedParticipantId, setCarouselPage)}
      />
      <ParticipantsSidebar
        isOpen={panel === 'people'}
        onClose={closePanel}
        isHost={isHost}
        role={role}
        user={user}
        participants={participants}
        isMicOn={isMicOn}
        isCameraOn={isCameraOn}
        joinRequests={joinRequests}
        onApproveRequest={handleApproveJoinRequest}
        onRejectRequest={handleRejectJoinRequest}
        onInvite={() => setShowInvitePeople(true)}
        onMuteAll={canRun ? () => {
          Array.from(participants.values()).forEach((p) => { if (p.isMicOn) socket?.emit('participant:mute', { sessionId, userId: p.userId, kind: 'mic' }); });
        } : undefined}
        guestRules={canRun ? { rules: guestRules.rules, onChange: guestRules.setRule, mayUnmute: guestRules.mayUnmute, onAskUnmute: guestRules.askUnmute } : undefined}
      />
      <MediaSidebar isOpen={panel === 'media'} onClose={closePanel} isHost={canRun} />
      {canRun && (
        <StreamPreviewPanel
          isOpen={panel === 'stream'}
          onClose={closePanel}
          onStage={backstage.onStage}
          stageOrder={backstage.stageOrder}
          looks={backstage.looks}
          onSwap={backstage.swapSeats}
          onLook={backstage.setLook}
          me={{ id: backstage.me, name: user?.name || 'Host', stream: localStream, cameraOn: isCameraOn, onStage: backstage.place === 'stage' }}
          hostId={backstage.hostId}
          scene={onAirScene}
          brand={backstage.liveScene?.brand}
          sources={sceneSources.streams}
          next={studioOn && nextScene ? backstage.liveScene?.scenes.find((x) => x.id === nextScene) ?? null : null}
          onTransition={() => { const ls = backstage.liveScene; if (ls && nextScene) socket?.emit('scene:set', { sessionId, setupId: ls.setupId, sceneId: nextScene }); setNextScene(null); }}
          programOnStage={stageView === 'program' && Boolean(backstage.liveScene?.active)}
        >
          <SceneList scene={backstage.liveScene} socket={socket} sessionId={sessionId} canEdit={isHost} screen={role === 'host' ? sceneSources : undefined} studio={studio} />
        </StreamPreviewPanel>
      )}
      {canRun && <ShowPanel isOpen={panel === 'show'} onClose={closePanel} studio={showCtl} />}
      <ChatSidebar
        isOpen={panel === 'chat'}
        onClose={closePanel}
        sessionId={sessionId}
        currentUserId={resolveUserId(user) || ''}
        currentUserName={resolveUserName(user, 'User')}
        socket={socket}
        canSend={guestRules.can.chat}
      />

      <SidebarIconRail
        canRun={canRun}
        isHost={isHost}
        active={panel}
        joinRequestCount={joinRequests.length}
        onToggle={togglePanel}
      />
      </div>


      {/* Modals — mounted unconditionally and driven by `isOpen`. Do NOT wrap
          these in `{showX && ...}`: each one owns an AnimatePresence keyed on
          isOpen, and an outer gate unmounts that wrapper the instant the flag
          flips, so the exit animation never plays and the modal hard-cuts out. */}
      <InvitePeopleModal isOpen={showInvitePeople} onClose={() => setShowInvitePeople(false)} sessionId={sessionId} />
      <StudioSettings isOpen={showStudioSettings} onClose={() => setShowStudioSettings(false)} />
      <LiveStreamPanel isOpen={showLiveStreamPanel} onClose={() => setShowLiveStreamPanel(false)} sessionId={sessionId} roomName={sessionId} preferSetupId={requestedSetup ?? backstage.liveScene?.setupId}
        preflight={canRun ? {
          micOn: isMicOn, cameraOn: isCameraOn, micStream: localMicStream ?? null, scene: backstage.liveScene ?? null,
          failed: sceneSources.failed, needs: sceneSources.needs,
          onScene: (sceneId) => { const ls = backstage.liveScene; if (ls) socket?.emit('scene:set', { sessionId, setupId: ls.setupId, sceneId }); },
        } : undefined} />




      <DeviceNotice />
      <StudioShortcuts
        isMicOn={isMicOn} toggleMic={toggleMic} toggleCamera={toggleCamera}
        toggleRaiseHand={isHost ? undefined : toggleRaiseHand}
        mark={canRun && isRecording ? marks.mark : undefined} undoMark={marks.undo}
        sceneKeys={sceneKeys}
        extraRows={canRun ? SHOW_KEY_ROWS : undefined}
      />

      {role !== 'host' && (
        <HostPresence
          socket={socket} sessionId={sessionId} onLeave={leaveSession}
          isMicOn={isMicOn} isCameraOn={isCameraOn} toggleMic={toggleMic} toggleCamera={toggleCamera}
          notify={(m) => showToast('info', m, 5000)}
        />
      )}

      <ReconnectingOverlay
        isVisible={isReconnecting}
        attempt={reconnectAttempt}
        maxAttempts={maxRetries}
        onCancel={() => router.push('/dashboard')}
      />

      {/* Needs its data guard (the props would deref null); isOpen drives the exit. */}
      {currentError && (
        <ErrorRecoveryModal
          isOpen={showErrorRecovery}
          onClose={() => {
            setShowErrorRecovery(false);
            // Clearing the error unmounts this modal, so defer it until the
            // exit animation has played — otherwise the close still hard-cuts
            // even with the outer flag gate removed.
            setTimeout(() => {
              setCurrentError(null);
              setErrorRetryAction(null);
            }, MODAL_EXIT_MS);
          }}
          error={currentError}
          onRetry={errorRetryAction || undefined}
        />
      )}
    </div>
  );
}
