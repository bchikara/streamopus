'use client';

import { memo, useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { StudioSceneEditor } from '@/components/stage/StudioSceneEditor';
import { useRouter } from 'next/navigation';
import type { Socket } from 'socket.io-client';
import ReconnectingOverlay from '@/components/studio/ReconnectingOverlay';
import { HostPresence } from '@/components/studio/HostPresence';
import { StudioPhoneCare } from '@/components/studio/ResumeCamera';
import { ErrorRecoveryModal } from '@/components/studio/modals/ErrorRecoveryModal';
import { StudioShortcuts } from '@/components/studio/StudioShortcuts';
import { SHOW_KEY_ROWS } from '@/components/studio/show/useShowKeys';
import { TalkbackChip } from '@/components/studio/producer/ProducerPresence';
import { CueCardLayer } from '@/components/studio/cue/CueCardLayer';
import type { CueCards } from '@/components/studio/cue/useCueCards';
import type { useSceneSources } from '@/components/studio/backstage/useSceneSources';
import type { Backstage } from '@/components/studio/backstage/useBackstage';
import type { Talkback } from '@/components/studio/producer/useTalkback';
import { useParticipants } from '@/contexts/studioStores';
import type { RecordingError } from '@/lib/errors/RecordingErrorHandler';
import { InvitePeopleModal, LiveStreamPanel, ProducerLivePanel, StudioSettings } from './lazyPanels';
import { MODAL_EXIT_MS, type StudioRole } from './hostViewParts';

type Flag = Dispatch<SetStateAction<boolean>>;
type Notify = (type: 'info', message: string, ms: number) => void;

export interface HostDialogsProps {
  sessionId: string;
  role: StudioRole;
  socket: Socket | null;
  backstage: Backstage;
  invite: boolean; setInvite: Flag;
  settings: boolean; setSettings: Flag;
  goLive: boolean; setGoLive: Flag;
  requestedSetup: string | null | undefined;
  isMicOn: boolean;
  isCameraOn: boolean;
  isRecording: boolean;
  /** A stream is going out (useLiveStatus), for the scene editor's on-air line. */
  liveNow: boolean;
  localStream: MediaStream | null;
  localMicStream: MediaStream | null | undefined;
  sceneSources: ReturnType<typeof useSceneSources>;
  toggleMic: () => void;
  toggleCamera: () => void;
  toggleRaiseHand: () => void;
  talkback: Talkback;
  marks: { mark: () => void; undo: () => void };
  sceneKeys: string[];
  cue: CueCards;
  leaveSession: () => void;
  showToast: Notify;
  reconnect: { visible: boolean; attempt: number; max: number };
  error: { current: RecordingError | null; show: boolean; setShow: (v: boolean) => void; clear: () => void; retry: (() => void) | null };
}

/** The producer's "talking to" chip needs everyone's names: it reads the store itself. */
function LiveTalkbackChip({ me }: { me: string }) {
  return <TalkbackChip me={me} participants={useParticipants()} />;
}

/** Go live: the producer's panel (host's setups), or the host's own with its pre-flight checks. */
function GoLive(p: HostDialogsProps) {
  const { setGoLive, socket, sessionId } = p;
  const live = p.backstage.liveScene;
  const close = useCallback(() => setGoLive(false), [setGoLive]);
  // "Edit scenes" in the pre-flight opens the studio's own editor (studio leftovers #5), never a new tab:
  // Go live steps aside while it is open and comes back when it closes, so nothing is lost.
  const [editing, setEditing] = useState(false);
  const editScenes = useCallback(() => { setGoLive(false); setEditing(true); }, [setGoLive]);
  const doneEditing = useCallback(() => { setEditing(false); setGoLive(true); }, [setGoLive]);
  const editor = editing && live ? createPortal(<StudioSceneEditor sessionId={sessionId} socket={socket} scene={live} liveNow={p.liveNow} isRecording={p.isRecording} streams={p.sceneSources.streams} onClose={doneEditing} />, document.body) : null;
  const onSetup = (setupId: string) => { if (!live?.chosen || live.setupId !== setupId) socket?.emit('scene:set', { sessionId, setupId }); };
  if (p.role === 'producer') return <ProducerLivePanel isOpen={p.goLive} onClose={close} sessionId={sessionId} preferSetupId={live?.setupId} onSetup={onSetup} />;
  return (
    <>
    {editor}
    <LiveStreamPanel isOpen={p.goLive} onClose={close} sessionId={sessionId} roomName={sessionId} preferSetupId={p.requestedSetup ?? live?.setupId}
      preflight={p.role !== 'guest' ? {
        micOn: p.isMicOn, cameraOn: p.isCameraOn, micStream: p.localMicStream ?? null, scene: live ?? null,
        failed: p.sceneSources.failed, needs: p.sceneSources.needs, sharing: p.sceneSources.sharing,
        onScene: (sceneId) => { if (live) socket?.emit('scene:set', { sessionId, setupId: live.setupId, sceneId }); },
        onEditScenes: editScenes,
      } : undefined}
      onSetup={onSetup} />
    </>
  );
}

/**
 * Modals, notices, shortcuts and overlays over the studio. Memoized. Modals
 * are mounted unconditionally and driven by `isOpen`: each owns an
 * AnimatePresence keyed on isOpen, and an outer gate would unmount it the
 * instant the flag flips, so the exit animation never plays.
 */
export const HostDialogs = memo(function HostDialogs(p: HostDialogsProps) {
  const router = useRouter();
  const { role, setInvite, setSettings, showToast, error } = p;
  const canRun = role !== 'guest';
  const isProducer = role === 'producer';
  const closeInvite = useCallback(() => setInvite(false), [setInvite]);
  const closeSettings = useCallback(() => setSettings(false), [setSettings]);
  const notify = useCallback((m: string) => showToast('info', m, 5000), [showToast]);
  const tb = p.talkback;
  const closeError = () => {
    error.setShow(false);
    // Clearing the error unmounts this modal, so defer it until the exit animation has played.
    setTimeout(error.clear, MODAL_EXIT_MS);
  };
  return (
    <>
      <InvitePeopleModal isOpen={p.invite} onClose={closeInvite} sessionId={p.sessionId} />
      <StudioSettings isOpen={p.settings} onClose={closeSettings} offStage={isProducer} />
      <GoLive {...p} />

      <StudioPhoneCare stream={p.localStream} cameraOn={p.isCameraOn} />
      <StudioShortcuts
        isMicOn={isProducer ? tb.talking : p.isMicOn} toggleMic={isProducer ? (tb.talking ? tb.stop : tb.start) : p.toggleMic}
        toggleCamera={p.toggleCamera} pushToTalkOnly={isProducer}
        toggleRaiseHand={role === 'guest' ? p.toggleRaiseHand : undefined}
        mark={canRun && p.isRecording ? p.marks.mark : undefined} undoMark={p.marks.undo}
        sceneKeys={p.sceneKeys}
        extraRows={canRun ? SHOW_KEY_ROWS : undefined}
      />

      <LiveTalkbackChip me={p.backstage.me} />
      <CueCardLayer cue={p.cue} />
      {role !== 'host' && (
        <HostPresence
          socket={p.socket} sessionId={p.sessionId} onLeave={p.leaveSession}
          isMicOn={p.isMicOn} isCameraOn={p.isCameraOn} toggleMic={p.toggleMic} toggleCamera={p.toggleCamera}
          notify={notify}
          runsShow={isProducer}
        />
      )}

      <ReconnectingOverlay isVisible={p.reconnect.visible} attempt={p.reconnect.attempt} maxAttempts={p.reconnect.max} onCancel={() => router.push('/dashboard')} />

      {/* Needs its data guard (the props would deref null); isOpen drives the exit. */}
      {error.current && (
        <ErrorRecoveryModal isOpen={error.show} onClose={closeError} error={error.current} onRetry={error.retry || undefined} />
      )}
    </>
  );
});
