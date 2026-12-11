'use client';

import { useCallback, useMemo } from 'react';
import { BackstageStrip } from '@/components/studio/backstage/BackstageStrip';
import { SceneHotkeys } from '@/components/stage/SceneStrip';
import MediaAudioReceiver from '@/components/studio/MediaAudioReceiver';
import { PlaybackAudio } from '@/components/studio/playback/PlaybackAudio';
import { ParticipantAudioControls } from '@/components/studio/ParticipantAudioControl';
import { StudioLoading } from '@/components/studio/StudioLoading';
import { StudioTopBar } from '@/components/studio/StudioTopBar';
import { isHoldingScene } from '@/components/studio/modals/GoLiveChecks';
import { RehearsalBar, RehearseButton } from '@/components/studio/attendee/Rehearsal';
import { WhiteboardSync } from '@/components/studio/whiteboard/useWhiteboard';
import { BoardDocProvider } from '@/components/studio/whiteboard/WhiteboardStage';
import '../../../app/studio/script-editor.css';
import { HostStage } from './HostStage';
import { HostPanels } from './HostPanels';
import { HostDialogs } from './HostDialogs';
import { StageNotices } from '../StageNotices';
import { HostDock } from './HostDock';
import { JoinFailed } from './hostViewParts';
import { useHostControls, useHostCore, useHostLayout } from './useHostView';
import { useLiveTranscriptCapture } from '@/components/studio/liveTranscript/useLiveTranscript';

/**
 * The host's, producer's and guest's studio. A thin wiring layer: the hooks
 * live in useHostView.ts, and the screen is four memoized parts, HostStage
 * (state line, program or grid, whiteboard, teleprompter), the dock
 * (backstage strip and control bar), HostPanels (the open side panel and the
 * rail) and HostDialogs (modals, notices, overlays). Whiteboard strokes,
 * program marks, levels, the prompter's position and each person's mute are
 * read in the components that draw them, so none of them re-renders this
 * (docs/STUDIO_PERFORMANCE.md).
 */

interface HostViewProps {
  sessionId: string;
  role?: 'host' | 'guest' | 'producer';
}

export default function HostView({ sessionId, role = 'host' }: HostViewProps) {
  const core = useHostCore(sessionId, role);
  const controls = useHostControls(sessionId, role, core);
  const layout = useHostLayout(sessionId, role, core);
  const view = useViewModel(role, core, controls, layout);

  if (core.session.error) return <JoinFailed error={core.session.error} />;
  if (!core.session.isJoined) {
    return (
      <StudioLoading
        label="Joining the studio"
        detail="Setting up your camera and mic"
        slowHint="Still connecting. Anything you already recorded is kept."
      />
    );
  }
  return <HostScreen sessionId={sessionId} role={role} core={core} controls={controls} layout={layout} view={view} />;
}

type Core = ReturnType<typeof useHostCore>;
type Controls = ReturnType<typeof useHostControls>;
type Layout = ReturnType<typeof useHostLayout>;

/** Values derived from the hooks, memoized so the memoized parts below keep their props. */
function useViewModel(role: 'host' | 'guest' | 'producer', core: Core, controls: Controls, layout: Layout) {
  const { session: s, backstage, scenes } = core;
  const canRun = role !== 'guest';
  const isHost = role === 'host';
  const myName = s.user?.name || (isHost ? 'Host' : 'You');
  const onStageMe = backstage.place === 'stage';
  const me = useMemo(() => ({ id: backstage.me, name: myName, stream: s.localStream, cameraOn: s.isCameraOn, onStage: onStageMe }), [backstage.me, myName, s.localStream, s.isCameraOn, onStageMe]);
  const live = backstage.liveScene;
  const programOn = canRun && layout.stageView === 'program' && scenes.vis.streamToggle && Boolean(live?.active);
  // A guest backstage is in the room but not being recorded.
  const beingRecorded = canRun ? s.isRecording : s.isRecording && onStageMe;
  const { script } = controls;
  const { handleCloseTeleprompter, setShowScriptEditor } = script;
  const isProducer = role === 'producer';
  const onEditScript = useCallback(() => { handleCloseTeleprompter(); setShowScriptEditor(true); }, [handleCloseTeleprompter, setShowScriptEditor]);
  const teleprompter = useMemo(() => ({
    open: script.showTeleprompter, onClose: handleCloseTeleprompter,
    script: isProducer ? controls.prompter.hostScript : script.scriptContent,
    onEdit: isProducer ? undefined : onEditScript, link: controls.prompter.link,
  }), [script.showTeleprompter, handleCloseTeleprompter, isProducer, controls.prompter.hostScript, script.scriptContent, onEditScript, controls.prompter.link]);
  const tb = core.producer.talkback;
  const producerTalk = useMemo(() => (isProducer ? { talking: tb.talking, to: core.producer.to, micStream: tb.micStream } : null), [isProducer, tb.talking, core.producer.to, tb.micStream]);
  const scriptPanel = useMemo(() => ({
    open: script.showScriptEditor, setOpen: setShowScriptEditor, editorRef: script.scriptEditorRef, fontSize: script.currentFontSize,
    onChange: script.handleScriptChange, onDecrease: script.decreaseFontSize, onIncrease: script.increaseFontSize, onFormat: script.applyFormat,
    openTeleprompter: controls.openTeleprompter,
  }), [script.showScriptEditor, setShowScriptEditor, script.scriptEditorRef, script.currentFontSize, script.handleScriptChange, script.decreaseFontSize,
    script.increaseFontSize, script.applyFormat, controls.openTeleprompter]);
  // Studio Mode's lined-up scene, shown beside Program on the stage (OBS Studio Mode: Preview and Program at full size).
  const { next: nextId, by: nextBy, transition } = core.studio;
  const nextScene = nextId ? live?.scenes.find((x) => x.id === nextId) ?? null : null;
  const nextUp = useMemo(() => (nextScene ? { scene: nextScene, by: nextBy, onTransition: transition } : null), [nextScene, nextBy, transition]);
  return { myName, me, programOn, beingRecorded, teleprompter, producerTalk, scriptPanel, nextUp };
}

interface ScreenProps { sessionId: string; role: 'host' | 'guest' | 'producer'; core: Core; controls: Controls; layout: Layout; view: ReturnType<typeof useViewModel> }

/** The reconnect overlay's and error dialog's inputs, memoized for HostDialogs. */
function useDialogInputs(s: Core['session']) {
  const reconnect = useMemo(() => ({ visible: s.isReconnecting, attempt: s.reconnectAttempt, max: s.maxRetries }), [s.isReconnecting, s.reconnectAttempt, s.maxRetries]);
  const { setCurrentError, setErrorRetryAction } = s;
  const clearError = useCallback(() => { setCurrentError(null); setErrorRetryAction(null); }, [setCurrentError, setErrorRetryAction]);
  const error = useMemo(() => ({ current: s.currentError, show: s.showErrorRecovery, setShow: s.setShowErrorRecovery, clear: clearError, retry: s.errorRetryAction }),
    [s.currentError, s.showErrorRecovery, s.setShowErrorRecovery, clearError, s.errorRetryAction]);
  return { reconnect, error };
}

/** Scene hotkeys, the top bar and the rehearsal bar. */
function HostTop({ sessionId, role, core, controls, layout, view, onInvite, onSettings }: ScreenProps & { onInvite: () => void; onSettings: () => void }) {
  const { session: s, backstage, scenes, attendee } = core;
  const canRun = role !== 'guest';
  const live = backstage.liveScene;
  const { setPanel, openGoLive } = layout;
  const planStream = scenes.vis.planInMore ? () => { scenes.plan(); controls.script.setShowScriptEditor(false); setPanel('stream'); } : undefined;
  return (
    <>
      {canRun && scenes.vis.scenesTab && <SceneHotkeys scene={live} socket={s.socket} sessionId={sessionId} studio={core.studio} />}

      <StudioTopBar
        holdingScene={isHoldingScene(live?.active?.name) ? live?.active?.name : undefined}
        sessionId={sessionId}
        title={backstage.sessionName || 'Studio'}
        isHost={role === 'host'}
        canRun={canRun}
        roomRecording={view.beingRecorded}
        readRecordingMs={s.readRecordingMs}
        onSettings={onSettings}
        onInvite={onInvite}
        onLiveStream={openGoLive}
        live={scenes.live}
        onPlanStream={planStream}
        rehearse={canRun && !attendee.rehearsal?.on ? <RehearseButton onStart={attendee.startRehearsal} recording={s.isRecording} /> : undefined}
      />
      <RehearsalBar rehearsal={attendee.rehearsal} role={role} onGoLive={canRun ? openGoLive : undefined} onEnd={canRun ? attendee.endRehearsal : undefined} />
    </>
  );
}

function HostScreen({ sessionId, role, core, controls, layout, view }: ScreenProps) {
  const { session: s, backstage, scenes, attendee } = core;
  const canRun = role !== 'guest';
  const isHost = role === 'host';
  const sessionName = backstage.sessionName || 'Studio';
  const { setShowInvitePeople, setShowStudioSettings, setPanel } = layout;
  const openInvite = useCallback(() => setShowInvitePeople(true), [setShowInvitePeople]);
  const openSettings = useCallback(() => setShowStudioSettings(true), [setShowStudioSettings]);
  const { reconnect, error } = useDialogInputs(s);
  // Everyone being recorded sends their own mic while the crew has the live transcript on; nothing is shown for it.
  useLiveTranscriptCapture(s.socket, sessionId, s.localMicStream ?? s.localStream, s.isMicOn, view.beingRecorded);

  return (
    <BoardDocProvider store={core.board.store}>
    <div className="relative flex h-dvh flex-col overflow-hidden bg-white font-tape text-black">
      <WhiteboardSync store={core.board.store} socket={s.socket} sessionId={sessionId} />
      <MediaAudioReceiver />
      <PlaybackAudio sessionId={sessionId} role={role} />
      <ParticipantAudioControls />
      <HostTop sessionId={sessionId} role={role} core={core} controls={controls} layout={layout} view={view} onInvite={openInvite} onSettings={openSettings} />

      {/* Stage column (stage, backstage, dock), then the open panel (docked, nothing covered), then the rail.
          Phones stack the rail above the stage; landscape phones keep clear of the notch (safe-area insets). */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 px-2 pb-2 max-sm:flex-col max-sm:gap-1.5 sm:pb-4 sm:pl-[max(env(safe-area-inset-left),16px)] sm:pr-[max(env(safe-area-inset-right),12px)] [@media(max-height:480px)]:pb-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <StageNotices />
          <HostStage
            sessionId={sessionId} role={role} socket={s.socket} sessionName={sessionName} myName={view.myName} backstage={backstage}
            stageView={layout.stageView} setStageView={layout.setStageView} nextUp={view.nextUp}
            streamToggle={scenes.vis.streamToggle} sceneOnAir={scenes.vis.onAir} sendToAir={scenes.vis.sendToAir} programOn={view.programOn}
            onAirScene={core.onAirScene} programSources={layout.programSources} failedSources={core.sceneSources.failed}
            cameraOffDevice={core.cameraOffDevice} spotlight={attendee.spotlight} me={view.me}
            stageHere={layout.stageHere} showSelf={backstage.place === 'stage' && !layout.selfViewHidden}
            showInviteCard={layout.showInviteCard && s.participants.size === 0} setShowInviteCard={layout.setShowInviteCard}
            user={s.user} localStream={s.localStream} localScreenStream={s.localScreenStream}
            isRecording={s.isRecording} isScreenSharing={s.contextIsScreenSharing} isCameraOn={s.isCameraOn} isMicOn={s.isMicOn} hasRaisedHand={s.hasRaisedHand}
            producerTalk={view.producerTalk} healthAlerts={layout.streamHealth.health?.alerts} panel={layout.panel} setPanel={setPanel}
            cancelCountdown={s.takeControls.cancel} board={core.board} teleprompter={view.teleprompter}
          />

          {canRun && (
            <BackstageStrip sessionId={sessionId} socket={s.socket} me={backstage.me} isHost={isHost} roomRecording={s.isRecording}
              crew={backstage.crew} invitees={backstage.invitees} onInvite={openInvite} />
          )}

          <HostDock sessionId={sessionId} role={role} core={core} controls={controls} layout={layout} beingRecorded={view.beingRecorded} />
        </div>

        <HostPanels
          sessionId={sessionId} role={role} socket={s.socket} user={s.user} sessionName={sessionName}
          panel={layout.panel} setPanel={setPanel} script={view.scriptPanel}
          isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} isRecording={s.isRecording} onInvite={openInvite}
          muteAll={attendee.muteAll} runPerson={attendee.run} liveNow={scenes.live.live}
          guestRules={controls.rulesPanel} cue={core.cue} away={layout.away} sceneKeys={controls.sceneKeys} scenesTab={scenes.vis.scenesTab} sceneOnAir={scenes.vis.onAir}
          backstage={backstage} me={view.me} onAirScene={core.onAirScene} programSources={layout.programSources} programOn={view.programOn}
          studio={core.studio} sceneSources={core.sceneSources} showCtl={core.showCtl} board={core.board} streamHealth={layout.streamHealth}
        />
      </div>

      <HostDialogs
        sessionId={sessionId} role={role} socket={s.socket} backstage={backstage}
        invite={layout.showInvitePeople} setInvite={setShowInvitePeople}
        settings={layout.showStudioSettings} setSettings={setShowStudioSettings}
        goLive={layout.showLiveStreamPanel} setGoLive={layout.setShowLiveStreamPanel} requestedSetup={layout.requestedSetup}
        isMicOn={s.isMicOn} isCameraOn={s.isCameraOn} isRecording={s.isRecording} liveNow={scenes.live.live}
        localStream={s.localStream} localMicStream={s.localMicStream} sceneSources={core.sceneSources}
        toggleMic={controls.guestRules.toggleMic} toggleCamera={s.toggleCamera} toggleRaiseHand={s.toggleRaiseHand}
        talkback={core.producer.talkback} marks={controls.marks} sceneKeys={controls.sceneKeys} cue={core.cue}
        leaveSession={s.leaveSession} showToast={s.showToast}
        reconnect={reconnect} error={error}
      />
    </div>
    </BoardDocProvider>
  );
}
