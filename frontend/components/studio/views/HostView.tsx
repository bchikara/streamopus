'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useHostSession } from '@/hooks/useHostSession';
import { useScriptTeleprompter } from '@/hooks/useScriptTeleprompter';
import { useScreenShare } from '@/hooks/useScreenShare';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { useBackstage } from '@/components/studio/backstage/useBackstage';
import { BackstageStrip } from '@/components/studio/backstage/BackstageStrip';
import { GuestBackstage } from '@/components/studio/backstage/GuestBackstage';
import { RecordingStartsNotice } from '@/components/studio/backstage/RecordingStartsNotice';
import { StreamPreviewPanel } from '@/components/stage/StreamPreviewPanel';
import { SceneHotkeys, SceneList } from '@/components/stage/SceneStrip';
import { useStudioMode } from '@/components/stage/useStudioMode';
import { ProgramStage } from '@/components/stage/ProgramStage';
import { SlideControls } from '@/components/stage/SlideControls';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { useGoLiveRequest } from '@/components/studio/backstage/useGoLiveRequest';
import { MediaSidebar } from '@/components/studio/sidebars';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import { PlaybackAudio } from '@/components/studio/playback/PlaybackAudio';
import Teleprompter from '@/components/studio/Teleprompter';
import ChatSidebar from '@/components/studio/ChatSidebar';
import { useUploadingNames } from '@/components/studio/upload/PersonUpload';
import ParticipantAudioControl from '@/components/studio/ParticipantAudioControl';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { useGuestRules } from '@/components/studio/GuestRules';
import { DeviceNotice } from '@/components/studio/DeviceNotice';
import { StudioPhoneCare } from '@/components/studio/ResumeCamera';
import { SoundPausedNotice } from '@/components/studio/SoundPausedNotice';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { ErrorRecoveryModal } from '@/components/studio/modals/ErrorRecoveryModal';
import { ParticipantsSidebar } from '@/components/studio/ParticipantsSidebar';
import { StudioControlBar } from '@/components/studio/StudioControlBar';
import { StudioTopBar } from '@/components/studio/StudioTopBar';
import { RecordCountdown } from '@/components/studio/RecordCountdown';
import { ScriptEditorPanel } from '@/components/studio/ScriptEditorPanel';
import { SidebarIconRail, type StudioPanel } from '@/components/studio/SidebarIconRail';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useSceneSources } from '@/components/studio/backstage/useSceneSources';
import { isHoldingScene } from '@/components/studio/modals/GoLiveChecks';
import { BTN_PRIMARY } from '@/components/tape/ui';
import '../../../app/studio/script-editor.css';
import { StudioShortcuts, useMarks } from '@/components/studio/StudioShortcuts';
import { useBreakoutAway } from '@/components/studio/breakouts/useBreakoutAway';
import { withoutAway } from '@/lib/studio/breakouts';
import { StreamHealthPanel } from '@/components/studio/health/StreamHealthPanel';
import { HealthNotice } from '@/components/studio/health/HealthNotice';
import { useStreamHealth } from '@/hooks/useStreamHealth';
import { useStudioShow } from '@/components/studio/show/useStudioShow';
import { SHOW_KEY_ROWS, useShowKeys } from '@/components/studio/show/useShowKeys';
import { useShowScene } from '@/lib/stage/useShow';
import { useSpeakerChoice, useStudioReactions } from './hostViewHooks';
import { StageHeader, type StageView } from './StageHeader';
import { ProducerSelf } from './ProducerSelf';
import { useProducerSeat } from '@/components/studio/producer/useProducerSeat';
import { TalkbackChip } from '@/components/studio/producer/ProducerPresence';
import { useStudioScenes } from './useStudioScenes';
import { useRemoteSceneSources } from '@/lib/stage/useRemoteSceneSources';
import { useCueCards } from '@/components/studio/cue/useCueCards';
import { CueCardLayer } from '@/components/studio/cue/CueCardLayer';
import { ChatCueOffer } from '@/components/studio/cue/ChatCueOffer';
import { useStudioPrompter } from '@/components/studio/prompter/useStudioPrompter';
import { useInteract } from '@/components/studio/interact/useInteract';
import { useAttendee, useHandSync } from '@/components/studio/attendee/useAttendee';
import { RehearsalBar, RehearseButton } from '@/components/studio/attendee/Rehearsal';
import { PersonControls } from '@/components/studio/attendee/PersonControls';
import { spotlightOrder } from '@/lib/studio/attendeeControls';
import { ProgramAnnotateBar, ProgramAnnotateOverlay, useProgramAnnotate } from '@/components/studio/presenter/ProgramAnnotate';
import { PresenterEntry, PresenterGrants } from '@/components/studio/presenter/PresenterGrants';
import { useWhiteboard } from '@/components/studio/whiteboard/useWhiteboard';
import { WhiteboardStage } from '@/components/studio/whiteboard/WhiteboardStage';
import { BoardContext } from '@/components/stage/BoardView';
import { boardColors } from '@/lib/stage/whiteboardSync';
// Panels and dialogs load as their own chunks on first open (lazyPanels.tsx).
import { InteractPanel, InvitePeopleModal, LiveStreamPanel, ProducerLivePanel, ShowPanel, StudioSettings, WhiteboardPanel, usePreloadPanels } from './lazyPanels';

/** Matches cue/Modal's exit transition (see components/cue/overlay.ts). Used to
 *  defer state teardown that would otherwise unmount a modal mid-animation. */
const MODAL_EXIT_MS = 250;

interface HostViewProps {
  sessionId: string;
  role?: 'host' | 'guest' | 'producer';
}

function JoinFailed({ error }: { error: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-6 text-black">
      <div className="w-full max-w-md rounded-[24px] border-2 border-black bg-white p-8 text-center shadow-[0_6px_0_0_#000]">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[#FFF1EE]">
          <AlertTriangle className="h-6 w-6 text-[#C42A14]" />
        </div>
        <p className="mb-1 text-[17px] font-semibold">Couldn&apos;t join the studio</p>
        <p className="mb-6 break-words text-[15px] text-[#4A4E55]">{error}</p>
        <button type="button" onClick={() => window.location.reload()} className={BTN_PRIMARY}>Try again</button>
      </div>
    </div>
  );
}

/** The stage with nobody on it (a producer before the host is back): say so instead of a blank box. */
function EmptyStage() {
  return (
    <div className="grid h-full w-full place-items-center rounded-[20px] bg-[#111] px-6 text-center text-white">
      <div className="max-w-sm">
        <p className="font-tape-display text-[20px] font-medium">Nobody is on stage</p>
        <p className="mt-1.5 text-[14px] text-[#C9CDD2]">The host is on stage once they join. Bring guests on from backstage below.</p>
      </div>
    </div>
  );
}

export default function HostView({ sessionId, role = 'host' }: HostViewProps) {
  const isHost = role === 'host';
  const isProducer = role === 'producer';
  // Producers run the show with the host: record, invite, scenes, Show panel, manage guests, and go live with the
  // host's saved setups while the host is in. No camera, no screen share, push-to-talk only; ending the session stays with the host.
  const canRun = role !== 'guest';
  const router = useRouter();

  // Hide-self-view (Jitsi #8477, 25 reactions: a top 'Zoom fatigue' fix). You stay on stage for everyone else.
  const [selfViewHidden, setSelfViewHidden] = useState(false);
  // Program (the on-air scene, as viewers see it) or People (the plain grid).
  const [stageView, setStageView] = useState<StageView>('people');
  const session = useHostSession(sessionId, role);
  const {
    user, isJoined, error,
    isRecording, readRecordingMs, isRecordingTransitioning,
    handleStartRecording, handleStopRecording, takeControls,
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
  const stillUploading = useUploadingNames(participants);
  const sessionName = backstage.sessionName || 'Studio';
  // Scenes only when a stream or the finished show is made, or a setup is chosen to go live (lib/studio/sceneVisibility.ts).
  const scenes = useStudioScenes(sessionId, role, backstage.liveScene);
  // The host's own scene sources (webcams, mics, a screen) go into the stream while they are on stage.
  const { getRoom, watchSceneSources } = useResilientStudio();
  const cue = useCueCards({ socket, sessionId, participants, canSend: canRun });
  const interact = useInteract(socket, sessionId);
  // Rehearsal, hand queue, Mute all, Spotlight, Presenter (components/studio/attendee/).
  const attendee = useAttendee({ socket, sessionId });
  useHandSync({ socket, sessionId, me: backstage.me, up: hasRaisedHand, toggle: toggleRaiseHand });
  // The shared whiteboard (tracker web-whiteboard): on the stage while open, on the stream as a scene source.
  const board = useWhiteboard({ socket, sessionId, me: backstage.me, role });
  const producer = useProducerSeat({
    enabled: isProducer && isJoined, connected: connectionState === 'connected', socket, sessionId, getRoom, me: backstage.me,
    talkPartner: backstage.talk?.mine ? backstage.talk.userId : null, participants, onStage: backstage.onStage, isRecording, onCue: () => cue.open(),
  });
  // Studio Mode: on/off is mine, the lined-up next scene is the crew's (components/stage/useStudioMode.ts).
  const studio = useStudioMode({ socket, sessionId, scene: backstage.liveScene, me: backstage.me });
  // The call camera's device, remembered while it is off so the scene can turn the same camera off.
  const callCamDevice = useRef<string | null>(null);
  const camDev = localStream?.getVideoTracks()[0]?.getSettings().deviceId;
  if (camDev) callCamDevice.current = camDev;
  const sceneSources = useSceneSources({ getRoom, scene: backstage.liveScene?.active ?? null, enabled: role === 'host' && isJoined && backstage.place === 'stage', cameraOffDevice: isCameraOn ? null : callCamDevice.current });
  // The live show (Show panel): drawn over the on-air scene here and on the stream, never saved into it.
  const showCtl = useStudioShow({ sessionId, room: isJoined ? getRoom() : null, notify: (m) => showToast('warning', m, 4000) });
  const onAirScene = useShowScene(backstage.liveScene?.active ?? null, showCtl.show, showCtl.offset, showCtl.moment);
  const sceneKeys = canRun && scenes.vis.scenesTab ? (backstage.liveScene?.scenes ?? []).flatMap((x) => (x.hotkey ? [x.hotkey.toLowerCase()] : [])) : [];
  useShowKeys({ enabled: canRun && isJoined, show: showCtl.show, sceneKeys, run: showCtl.run });
  // A guest backstage is in the room but not being recorded.
  const beingRecorded = canRun ? isRecording : isRecording && backstage.place === 'stage';

  const marks = useMarks({ socket, sessionId, isRecording, canRun, userId: user?.id, notify: (t, m) => showToast(t, m, 3000) });
  // The host's saves tell shared readers to fetch the script again (prompter/useStudioPrompter).
  const scriptSavedRef = useRef<() => void>(() => undefined);
  const script = useScriptTeleprompter(sessionId, () => scriptSavedRef.current());
  const {
    showScriptMenu, setShowScriptMenu,
    showScriptEditor, setShowScriptEditor,
    showTeleprompter, setShowTeleprompter,
    scriptContent, currentFontSize,
    scriptEditorRef,
    handleScriptChange, handleOpenTeleprompter, handleCloseTeleprompter,
    applyFormat, increaseFontSize, decreaseFontSize,
  } = script;
  const openTeleprompter = () => handleOpenTeleprompter(() => undefined, () => undefined);
  const prompter = useStudioPrompter({ socket, sessionId, role, me: backstage.me, participants, isOpen: showTeleprompter, open: openTeleprompter, onSavedRef: scriptSavedRef });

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
  // A host's private talk while live is allowed but kept off the stream (egress page mutes them); tell the host so.
  const hostTalkLive = useLiveStatus(sessionId, isHost && Boolean(backstage.talk?.mine)).live;
  const requestedSetup = useGoLiveRequest({ socket, isHost, hostId: backstage.hostId, liveSetupId: backstage.liveScene?.setupId, sessionId, onOpenGoLive: () => setShowLiveStreamPanel(true) });
  const [showInviteCard, setShowInviteCard] = useState(true);
  // One panel slot on the right: opening one closes the other.
  const [panel, setPanel] = useState<StudioPanel | null>(null);
  const togglePanel = (next: StudioPanel) => { setShowScriptEditor(false); setPanel((cur) => (cur === next ? null : next)); };
  useEffect(() => { if (showScriptEditor) setPanel(null); }, [showScriptEditor]);
  const closePanel = () => setPanel(null);
  // Stream health for the host and producers (components/studio/health).
  const streamHealth = useStreamHealth(sessionId, canRun && isJoined);
  // A producer draws the host's scene sources from the room (the stream renderer's tracks), so their Stream view matches the stream.
  const hostSources = useRemoteSceneSources({ getRoom, watch: watchSceneSources, hostId: backstage.hostId, enabled: isProducer && isJoined && (stageView === 'program' || panel === 'stream') });
  const programSources = isProducer ? hostSources : sceneSources.streams;
  // Drawing on the program while presenting (tracker web-annotation); marks show for everyone watching Program.
  const annotate = useProgramAnnotate({ socket, sessionId, enabled: canRun && stageView === 'program' && Boolean(backstage.liveScene?.active), canDraw: canRun });

  const speaker = useSpeakerChoice(localStream);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const { reactions: participantReactions, remove: removeReaction } = useStudioReactions(socket);

  usePreloadPanels(isJoined && canRun);
  // Guests away in breakout rooms have no video here: no empty tiles for them (People says "In <Room>").
  const away = useBreakoutAway(sessionId);
  const stageHere = useMemo(() => withoutAway(backstage.onStage, away), [backstage.onStage, away]);

  // Reset invite card when participants join
  useEffect(() => {
    if (participants.size > 0) setShowInviteCard(true);
  }, [participants.size]);

  if (error) return <JoinFailed error={error} />;

  if (!isJoined) {
    return (
      <StudioLoading
        label="Joining the studio"
        detail="Setting up your camera and mic"
        slowHint="Still connecting. Anything you already recorded is kept."
      />
    );
  }

  const myName = user?.name || (isHost ? 'Host' : 'You');
  const me = { id: backstage.me, name: myName, stream: localStream, cameraOn: isCameraOn, onStage: backstage.place === 'stage' };
  const showSelf = backstage.place === 'stage' && !selfViewHidden;
  const programOn = canRun && stageView === 'program' && scenes.vis.streamToggle && Boolean(backstage.liveScene?.active);
  // Only a producer can face an empty stage: the host is always on it, a backstage guest sees their own screen.
  const stageEmpty = !programOn && isProducer && stageHere.size === 0;
  const liveScene = backstage.liveScene;

  return (
    <BoardContext.Provider value={board.doc}>
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <MediaAudioReceiver />
      <PlaybackAudio sessionId={sessionId} role={role} />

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

      {canRun && scenes.vis.scenesTab && <SceneHotkeys scene={liveScene} socket={socket} sessionId={sessionId} studio={studio} />}

      <StudioTopBar
        holdingScene={isHoldingScene(liveScene?.active?.name) ? liveScene?.active?.name : undefined}
        sessionId={sessionId}
        title={sessionName}
        isHost={isHost}
        canRun={canRun}
        roomRecording={beingRecorded}
        readRecordingMs={readRecordingMs}
        onSettings={() => setShowStudioSettings(true)}
        onInvite={() => setShowInvitePeople(true)}
        onLiveStream={() => setShowLiveStreamPanel(true)}
        live={scenes.live}
        onPlanStream={scenes.vis.planInMore ? () => { scenes.plan(); setShowScriptEditor(false); setPanel('stream'); } : undefined}
        rehearse={canRun && !attendee.rehearsal?.on ? <RehearseButton onStart={attendee.startRehearsal} recording={isRecording} /> : undefined}
      />
      <RehearsalBar rehearsal={attendee.rehearsal} role={role} onGoLive={canRun ? () => setShowLiveStreamPanel(true) : undefined} onEnd={canRun ? attendee.endRehearsal : undefined} />

      {/* Stage column (stage, backstage, dock), then the open panel (docked, nothing covered), then the rail.
          Phones stack the rail above the stage; landscape phones keep clear of the notch (safe-area insets). */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-2 pb-2 max-sm:flex-col max-sm:gap-1.5 sm:pb-4 sm:pl-[max(env(safe-area-inset-left),16px)] sm:pr-[max(env(safe-area-inset-right),12px)] [@media(max-height:480px)]:pb-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* The stage sits on a grey panel with its state line above it (StreamYard, Riverside producer mode). */}
          <section aria-label="Stage" className={`flex min-h-0 flex-1 flex-col ${canRun ? 'md:rounded-[24px] md:bg-[#F6F7F8] md:p-3' : ''}`}>
            {canRun && (
              <StageHeader
                sceneName={scenes.vis.streamToggle && liveScene?.active ? liveScene.active.name : undefined}
                onStageCount={backstage.onStage.size + (backstage.place === 'stage' ? 1 : 0)}
                view={stageView}
                onView={setStageView}
                pending={scenes.vis.sendToAir ? { onSend: () => socket?.emit('scene:publish', { sessionId }) } : undefined}
                talk={backstage.talk?.mine ? { name: backstage.talk.name, onEnd: backstage.endTalk, offAir: isHost && hostTalkLive } : undefined}
                self={isProducer ? <ProducerSelf name={myName} talking={producer.talkback.talking} to={producer.to} micStream={producer.talkback.micStream} /> : undefined}
              />
            )}
            <div className="relative min-h-0 flex-1">
              <GuestBackstage
                place={role === 'guest' ? backstage.place : null}
                hostName={backstage.hostName}
                talkingWith={role === 'guest' ? backstage.talk?.name ?? null : null}
                localStream={localStream}
                isCameraOn={isCameraOn}
              />
              <RecordingStartsNotice isRecording={isRecording} place={backstage.place} />
              {canRun && panel !== 'health' && <HealthNotice alerts={streamHealth.health?.alerts ?? []} onOpen={() => setPanel('health')} />}
              <RecordCountdown onCancel={canRun ? takeControls.cancel : undefined} />
              <WhiteboardStage board={board} colors={boardColors(liveScene?.brand?.colors)} title={sessionName} />
              {programOn && <ProgramAnnotateBar a={annotate} scene={liveScene?.active} />}
              {role === 'guest' && <PresenterEntry sessionId={sessionId} me={backstage.me} />}
              {programOn && liveScene?.active && <SlideControls scene={liveScene.active} onSet={(layerId, index) => socket?.emit('slide:set', { sessionId, layerId, index })} />}
              {programOn && liveScene?.active ? (
                <ProgramStage
                  scene={onAirScene ?? liveScene.active}
                  brand={liveScene.brand}
                  sources={programSources}
                  failed={sceneSources.failed}
                  cameraOffDevice={isCameraOn ? null : callCamDevice.current}
                  onStage={backstage.onStage}
                  stageOrder={spotlightOrder(backstage.stageOrder, attendee.spotlight)}
                  looks={backstage.looks}
                  me={me}
                  hostId={backstage.hostId}
                  overlay={<ProgramAnnotateOverlay a={annotate} />}
                />
              ) : stageEmpty ? <EmptyStage /> : (
                <ParticipantGrid
                  participants={stageHere}
                  showSelf={showSelf}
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
                  onReactionComplete={removeReaction}
                  onHideInviteCard={() => setShowInviteCard(false)}
                  sessionId={sessionId}
                />
              )}
              <Teleprompter
                isOpen={showTeleprompter}
                onClose={handleCloseTeleprompter}
                scriptContent={isProducer ? prompter.hostScript : scriptContent}
                onEdit={isProducer ? undefined : () => { handleCloseTeleprompter(); setShowScriptEditor(true); }}
                link={prompter.link}
              />
            </div>
          </section>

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
            offStage={isProducer}
            talkback={producer.dock}
            sessionId={sessionId}
            isRecording={beingRecorded}
            isRecordingTransitioning={isRecordingTransitioning}
            readRecordingMs={readRecordingMs}
            micStream={localMicStream}
            selfViewHidden={selfViewHidden}
            onToggleSelfView={isProducer ? undefined : () => setSelfViewHidden((v) => !v)}
            onStartRecording={handleStartRecording}
            onStopRecording={handleStopRecording}
            counting={takeControls.counting}
            onCancelCountdown={takeControls.cancel}
            paused={takeControls.paused}
            onPause={canRun ? takeControls.pause : undefined}
            onResume={canRun ? takeControls.resume : undefined}
            onMark={canRun ? marks.mark : undefined}
            markCount={marks.count}
            isMicOn={isMicOn}
            isCameraOn={isCameraOn}
            hasRaisedHand={hasRaisedHand}
            onToggleMic={toggleMic}
            onToggleCamera={toggleCamera}
            onToggleRaiseHand={toggleRaiseHand}
            showSpeakerMenu={speaker.open}
            setShowSpeakerMenu={speaker.setOpen}
            audioOutputDevices={speaker.devices}
            selectedSpeaker={speaker.selected}
            onSelectSpeaker={speaker.select}
            showReactionPicker={showReactionPicker}
            setShowReactionPicker={setShowReactionPicker}
            onSendReaction={sendReaction}
            showScriptMenu={showScriptMenu}
            setShowScriptMenu={setShowScriptMenu}
            showScriptEditor={showScriptEditor}
            setShowScriptEditor={setShowScriptEditor}
            showTeleprompter={showTeleprompter}
            setShowTeleprompter={setShowTeleprompter}
            onOpenTeleprompter={openTeleprompter}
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
            stillUploading={stillUploading}
            leaveSession={leaveSession}
          />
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
        onOpenTeleprompter={openTeleprompter}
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
        onInvite={() => setShowInvitePeople(true)}
        onMuteAll={canRun ? attendee.muteAll : undefined}
        onPersonAction={canRun ? attendee.run : undefined}
        personControls={canRun ? (p) => <PersonControls userId={p.userId} name={p.userName || 'Guest'} targetRole={p.role ?? 'guest'} viewer={role} live={scenes.live.live} onAction={attendee.run} /> : undefined}
        guestRules={canRun ? { rules: guestRules.rules, onChange: guestRules.setRule, mayUnmute: guestRules.mayUnmute, onAskUnmute: guestRules.askUnmute } : undefined}
        onCue={canRun ? cue.open : undefined}
        roleMenu={isHost ? { sessionId, isRecording } : undefined}
        extra={canRun ? <PresenterGrants socket={socket} sessionId={sessionId} participants={participants} /> : undefined}
        away={away}
      />
      <MediaSidebar isOpen={panel === 'media'} onClose={closePanel} isHost={canRun} sceneKeys={sceneKeys} />
      {canRun && (
        <StreamPreviewPanel
          isOpen={panel === 'stream'}
          onClose={closePanel}
          onStage={backstage.onStage}
          stageOrder={backstage.stageOrder}
          looks={backstage.looks}
          onSwap={backstage.swapSeats}
          onLook={backstage.setLook}
          me={me}
          hostId={backstage.hostId}
          scene={onAirScene}
          brand={liveScene?.brand}
          sources={programSources}
          next={studio.next ? liveScene?.scenes.find((x) => x.id === studio.next) ?? null : null}
          nextBy={studio.by}
          onTransition={studio.transition}
          programOnStage={programOn}
        >
          <SceneList scene={liveScene} socket={socket} sessionId={sessionId} canEdit={isHost} screen={role === 'host' ? sceneSources : undefined} studio={studio} />
        </StreamPreviewPanel>
      )}
      {canRun && <ShowPanel isOpen={panel === 'show'} onClose={closePanel} studio={showCtl} />}
      {canRun && <WhiteboardPanel isOpen={panel === 'board'} onClose={closePanel} board={board} participants={participants} title={sessionName} />}
      {canRun && (
        <StreamHealthPanel isOpen={panel === 'health'} onClose={closePanel} state={streamHealth}
          guests={[...participants.values()].filter((p) => p.role === 'guest').map((p) => ({ id: p.userId, name: p.userName, quality: p.connectionQuality }))} />
      )}
      <InteractPanel isOpen={panel === 'interact'} onClose={closePanel} interact={interact} crew={canRun} sessionId={sessionId} />
      <ChatSidebar
        isOpen={panel === 'chat'}
        onClose={closePanel}
        sessionId={sessionId}
        currentUserId={resolveUserId(user) || ''}
        currentUserName={resolveUserName(user, 'User')}
        socket={socket}
        canSend={guestRules.can.chat}
        cueOffer={canRun ? (input, clear) => <ChatCueOffer cue={cue} input={input} clear={clear} /> : undefined}
      />

      <SidebarIconRail
        canRun={canRun}
        active={panel}
        onToggle={togglePanel}
        showScenes={scenes.vis.scenesTab}
      />
      </div>

      {/* Modals — mounted unconditionally and driven by `isOpen`. Do NOT wrap
          these in `{showX && ...}`: each one owns an AnimatePresence keyed on
          isOpen, and an outer gate unmounts that wrapper the instant the flag
          flips, so the exit animation never plays and the modal hard-cuts out. */}
      <InvitePeopleModal isOpen={showInvitePeople} onClose={() => setShowInvitePeople(false)} sessionId={sessionId} />
      <StudioSettings isOpen={showStudioSettings} onClose={() => setShowStudioSettings(false)} offStage={isProducer} />
      {isProducer && <ProducerLivePanel isOpen={showLiveStreamPanel} onClose={() => setShowLiveStreamPanel(false)} sessionId={sessionId} preferSetupId={liveScene?.setupId} />}
      {!isProducer && <LiveStreamPanel isOpen={showLiveStreamPanel} onClose={() => setShowLiveStreamPanel(false)} sessionId={sessionId} roomName={sessionId} preferSetupId={requestedSetup ?? liveScene?.setupId}
        preflight={canRun ? {
          micOn: isMicOn, cameraOn: isCameraOn, micStream: localMicStream ?? null, scene: liveScene ?? null,
          failed: sceneSources.failed, needs: sceneSources.needs,
          onScene: (sceneId) => { if (liveScene) socket?.emit('scene:set', { sessionId, setupId: liveScene.setupId, sceneId }); },
        } : undefined} />}

      <DeviceNotice />
      <StudioPhoneCare stream={localStream} cameraOn={isCameraOn} />
      <SoundPausedNotice />
      <StudioShortcuts
        isMicOn={isProducer ? producer.talkback.talking : isMicOn} toggleMic={isProducer ? (producer.talkback.talking ? producer.talkback.stop : producer.talkback.start) : toggleMic}
        toggleCamera={toggleCamera} pushToTalkOnly={isProducer}
        toggleRaiseHand={role === 'guest' ? toggleRaiseHand : undefined}
        mark={canRun && isRecording ? marks.mark : undefined} undoMark={marks.undo}
        sceneKeys={sceneKeys}
        extraRows={canRun ? SHOW_KEY_ROWS : undefined}
      />

      <TalkbackChip me={backstage.me} participants={participants} />
      <CueCardLayer cue={cue} />
      {role !== 'host' && (
        <HostPresence
          socket={socket} sessionId={sessionId} onLeave={leaveSession}
          isMicOn={isMicOn} isCameraOn={isCameraOn} toggleMic={toggleMic} toggleCamera={toggleCamera}
          notify={(m) => showToast('info', m, 5000)}
          runsShow={isProducer}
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
    </BoardContext.Provider>
  );
}
