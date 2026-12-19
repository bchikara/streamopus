'use client';

import { useCallback } from 'react';
import { StudioControlBar } from '@/components/studio/StudioControlBar';
import { useDockShare } from './dockShare';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import type { StudioRole } from './hostViewParts';
import { useRecordLock } from '@/hooks/useRecordLock';
import type { useHostControls, useHostCore, useHostLayout } from './useHostView';

interface Props {
  sessionId: string;
  role: StudioRole;
  core: ReturnType<typeof useHostCore>;
  controls: ReturnType<typeof useHostControls>;
  layout: ReturnType<typeof useHostLayout>;
  beingRecorded: boolean;
}

/** The control bar under the stage, wired from HostView's hooks (kept apart so HostView stays a short list of parts). */
export function HostDock({ sessionId, role, core, controls, layout, beingRecorded }: Props) {
  const { session: s, producer } = core;
  const { takeControls } = s;
  const { marks, script, share, guestRules, openTeleprompter } = controls;
  const canRun = role !== 'guest';
  const isProducer = role === 'producer';
  const { speaker, setSelfViewHidden } = layout;
  // A webinar set to host-only recording turns a producer's Record off in advance (hooks/useRecordLock.ts).
  const recordLocked = useRecordLock(sessionId, role, s.socket);
  const { showToast } = s;
  const notify = useCallback((type: 'info' | 'warning', m: string) => showToast(type, m, 5000), [showToast]);
  // Share fills the scene's Screen when the setup has one (dockShare.ts), so the dock and the Scenes tab are one path.
  // A second or third screen at once (hooks/useExtraScreens.ts); closing the picker is a choice, a real failure is one calm line.
  const studio = useStudioState();
  const { shareAnotherScreen } = useStudioActions();
  const shareAnother = useCallback(() => {
    shareAnotherScreen().catch((err: Error) => { if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') showToast('error', 'Could not share another screen', 4000); });
  }, [shareAnotherScreen, showToast]);
  const dockShare = useDockShare({
    isHost: role === 'host', scene: core.backstage.liveScene ?? null, sources: core.sceneSources, notify,
    plain: { on: s.contextIsScreenSharing, start: () => void guestRules.startScreenShare(), stop: share.stopScreenShare },
  });
  return (
    <StudioControlBar
      isHost={role === 'host'}
      canRecord={canRun}
      recordLocked={recordLocked}
      offStage={isProducer}
      talkback={producer.dock}
      sessionId={sessionId}
      isRecording={beingRecorded}
      isRecordingTransitioning={s.isRecordingTransitioning}
      readRecordingMs={s.readRecordingMs}
      micStream={s.localMicStream}
      selfViewHidden={layout.selfViewHidden}
      onToggleSelfView={isProducer ? undefined : () => setSelfViewHidden((v) => !v)}
      onStartRecording={s.handleStartRecording}
      onStopRecording={s.handleStopRecording}
      counting={takeControls.counting}
      onCancelCountdown={takeControls.cancel}
      paused={takeControls.paused}
      onPause={canRun && !recordLocked ? takeControls.pause : undefined}
      onResume={canRun && !recordLocked ? takeControls.resume : undefined}
      onMark={canRun ? marks.mark : undefined}
      markCount={marks.count}
      isMicOn={s.isMicOn}
      isCameraOn={s.isCameraOn}
      hasRaisedHand={s.hasRaisedHand}
      onToggleMic={guestRules.toggleMic}
      onToggleCamera={s.toggleCamera}
      onToggleRaiseHand={s.toggleRaiseHand}
      showSpeakerMenu={speaker.open}
      setShowSpeakerMenu={speaker.setOpen}
      audioOutputDevices={speaker.devices}
      selectedSpeaker={speaker.selected}
      onSelectSpeaker={speaker.select}
      showReactionPicker={layout.showReactionPicker}
      setShowReactionPicker={layout.setShowReactionPicker}
      onSendReaction={s.sendReaction}
      showScriptMenu={script.showScriptMenu}
      setShowScriptMenu={script.setShowScriptMenu}
      showScriptEditor={script.showScriptEditor}
      setShowScriptEditor={script.setShowScriptEditor}
      showTeleprompter={script.showTeleprompter}
      setShowTeleprompter={script.setShowTeleprompter}
      onOpenTeleprompter={openTeleprompter}
      isScreenSharing={dockShare.on}
      showShareMenu={share.showShareMenu}
      setShowShareMenu={share.setShowShareMenu}
      onStartScreenShare={dockShare.start}
      onStopScreenShare={dockShare.stop}
      onShareAnother={studio.canShareAnotherScreen ? shareAnother : undefined}
      onShowToast={s.showToast}
      connectionQuality={s.connectionQuality}
      connectionState={s.connectionState}
      connectionMetrics={s.connectionMetrics}
      socket={s.socket}
      stillUploading={core.stillUploading}
      leaveSession={s.leaveSession}
    />
  );
}
