'use client';

import { memo, useCallback, useMemo, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { BTN_PRIMARY_SM } from '@/components/tape/ui';
import type { Socket } from 'socket.io-client';
import { GuestBackstage } from '@/components/studio/backstage/GuestBackstage';
import { StageRecordingNotice } from '@/components/studio/notice/useShowRecordingNotice';
import type { Backstage } from '@/components/studio/backstage/useBackstage';
import { ProgramStage } from '@/components/stage/ProgramStage';
import { SlideControls } from '@/components/stage/SlideControls';
import { LiveSourceControls } from '@/components/studio/liveSources/LiveSourceControls';
import { HealthNotice } from '@/components/studio/health/HealthNotice';
import { RecordCountdown } from '@/components/studio/RecordCountdown';
import { ParticipantGrid } from '@/components/studio/ParticipantGrid';
import Teleprompter from '@/components/studio/Teleprompter';
import type { StudioPanel as Panel } from '@/components/studio/SidebarIconRail';
import { PresenterEntry } from '@/components/studio/presenter/PresenterGrants';
import { ProgramAnnotateBar, ProgramAnnotateOverlay, useProgramAnnotate } from '@/components/studio/presenter/ProgramAnnotate';
import { WhiteboardStage } from '@/components/studio/whiteboard/WhiteboardStage';
import type { BoardHandle } from '@/components/studio/whiteboard/useWhiteboard';
import type { PrompterLink } from '@/components/studio/prompter/usePrompterLink';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { useLiveStatus } from '@/hooks/useLiveStatus';
import { boardColors } from '@/lib/stage/whiteboardSync';
import type { Scene } from '@/lib/stage/scene';
import { spotlightOrder } from '@/lib/studio/attendeeControls';
import type { ProgramInput } from '@/components/stage/programTiles';
import { StageHeader, type StageView } from './StageHeader';
import { ProducerSelf } from './ProducerSelf';
import { useStudioReactions } from './hostViewHooks';
import { EmptyStage, type StudioRole } from './hostViewParts';

const NO_ALERTS: never[] = [];

export interface HostStageProps {
  sessionId: string;
  role: StudioRole;
  socket: Socket | null;
  sessionName: string;
  myName: string;
  backstage: Backstage;
  stageView: StageView;
  setStageView: Dispatch<SetStateAction<StageView>>;
  /** Scenes matter now (the People / Stream switch). */
  streamToggle: boolean;
  /** The scene is really going out (lib/studio/sceneVisibility.ts onAir). */
  sceneOnAir: boolean;
  programOn: boolean;
  onAirScene: Scene | null;
  programSources: Map<string, MediaStream> | undefined;
  failedSources: string[];
  cameraOffDevice: string | null;
  spotlight: string | null;
  me: ProgramInput['me'];
  stageHere: Map<string, StudioParticipant>;
  showSelf: boolean;
  showInviteCard: boolean;
  setShowInviteCard: Dispatch<SetStateAction<boolean>>;
  user: { name?: string | null } | null;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  isRecording: boolean;
  isScreenSharing: boolean;
  isCameraOn: boolean;
  isMicOn: boolean;
  hasRaisedHand: boolean;
  producerTalk: { talking: boolean; to: string; micStream: MediaStream | null } | null;
  healthAlerts: Parameters<typeof HealthNotice>[0]['alerts'] | undefined;
  panel: Panel | null;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  cancelCountdown: () => void;
  board: BoardHandle;
  teleprompter: { open: boolean; onClose: () => void; script: string; onEdit?: () => void; link?: PrompterLink };
  /** Studio Mode's lined-up scene: drawn beside Program on a wide stage, with Transition. */
  nextUp?: { scene: Scene; by: string | null; onTransition: () => void } | null;
}

/** The header over the stage: scene name, People / Stream, my private talk. */
function Header(p: HostStageProps & { canRun: boolean }) {
  const { backstage: b, sessionId } = p;
  const isHost = p.role === 'host';
  // A host's private talk while live is allowed but kept off the stream (egress page mutes them); tell the host so.
  const hostTalkLive = useLiveStatus(sessionId, isHost && Boolean(b.talk?.mine)).live;
  const live = b.liveScene;
  return (
    <StageHeader
      sceneName={p.streamToggle && live?.active ? live.active.name : undefined}
      onAir={p.sceneOnAir}
      onStageCount={b.onStage.size + (b.place === 'stage' ? 1 : 0)}
      view={p.stageView}
      onView={p.setStageView}
      talk={b.talk?.mine ? { name: b.talk.name, onEnd: b.endTalk, offAir: isHost && hostTalkLive } : undefined}
      self={p.producerTalk ? <ProducerSelf name={p.myName} talking={p.producerTalk.talking} to={p.producerTalk.to} micStream={p.producerTalk.micStream} /> : undefined}
    />
  );
}

const MONITOR_LABEL = 'rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide';

/**
 * Studio Mode on a wide stage: Preview (the lined-up scene) and Program side by
 * side at full size, OBS Studio Mode's layout, instead of two thumbnails in the
 * Scenes panel. Without a lined-up scene, or on a narrow screen, only Program.
 * The program sits at the same place in the tree either way: lining a scene
 * up used to wrap it in new elements, which drew the program afresh and put
 * a black frame on every camera (owner bug 2026-12-20).
 */
function TwoUp({ p, children }: { p: HostStageProps; children: ReactNode }) {
  const n = p.nextUp;
  const { backstage: b } = p;
  return (
    <div className="flex h-full gap-3 max-lg:block">
      {n && (
        <div aria-label="Preview" role="region" className="flex min-w-0 flex-1 flex-col gap-1.5 max-lg:hidden">
          <p className="flex h-9 items-center gap-2 text-[13px]"><span className={`${MONITOR_LABEL} border-[1.5px] border-dashed border-black`}>Next</span>
            <span className="min-w-0 truncate font-medium">{n.scene.name}</span>{n.by && <span className="truncate text-[#4A4E55]">Lined up by {n.by}</span>}
            <button type="button" onClick={n.onTransition} className={`${BTN_PRIMARY_SM} ml-auto !py-1 !text-[13px]`}>Transition</button></p>
          <div className="min-h-0 flex-1">
            <ProgramStage scene={n.scene} brand={b.liveScene?.brand} sources={p.programSources} onStage={b.onStage} stageOrder={b.stageOrder} looks={b.looks} me={p.me} hostId={b.hostId} />
          </div>
        </div>
      )}
      <div aria-label={n ? 'Program' : undefined} role={n ? 'region' : undefined} className="flex h-full min-w-0 flex-1 flex-col gap-1.5">
        {n && <p className="flex h-9 items-center text-[13px] max-lg:hidden"><span className={`${MONITOR_LABEL} bg-black text-white`}>Program</span></p>}
        <div className="h-full min-h-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

/** The program (on-air scene) with its marks, or the people grid. */
function StagePicture(p: HostStageProps & { canRun: boolean }) {
  const { backstage: b, socket, sessionId } = p;
  const live = b.liveScene;
  // Drawing on the program while presenting (tracker web-annotation); marks show for everyone watching Program.
  const annotate = useProgramAnnotate({ socket, sessionId, enabled: p.canRun && p.stageView === 'program' && Boolean(live?.active), canDraw: p.canRun });
  const overlay = useMemo(() => <ProgramAnnotateOverlay a={annotate} />, [annotate]);
  const stageOrder = useMemo(() => spotlightOrder(b.stageOrder, p.spotlight), [b.stageOrder, p.spotlight]);
  const { reactions, remove } = useStudioReactions(socket);
  const { setShowInviteCard } = p;
  const hideInvite = useCallback(() => setShowInviteCard(false), [setShowInviteCard]);
  const onSlide = useCallback((layerId: string, index: number) => { socket?.emit('slide:set', { sessionId, layerId, index }); }, [socket, sessionId]);
  // Only a producer can face an empty stage: the host is always on it, a backstage guest sees their own screen.
  const stageEmpty = !p.programOn && p.role === 'producer' && p.stageHere.size === 0;
  return (
    <>
      {p.programOn && <ProgramAnnotateBar a={annotate} scene={live?.active} />}
      {p.role === 'guest' && <PresenterEntry sessionId={sessionId} me={b.me} />}
      {p.programOn && live?.active && <SlideControls scene={live.active} onSet={onSlide} />}
      {p.programOn && p.canRun && live?.active && <LiveSourceControls scene={p.onAirScene ?? live.active} socket={socket} sessionId={sessionId} />}
      {p.programOn && live?.active ? (
        <TwoUp p={p}>
        <ProgramStage
          scene={p.onAirScene ?? live.active}
          brand={live.brand}
          sources={p.programSources}
          failed={p.failedSources}
          cameraOffDevice={p.cameraOffDevice}
          onStage={b.onStage}
          stageOrder={stageOrder}
          looks={b.looks}
          me={p.me}
          hostId={b.hostId}
          overlay={overlay}
        />
        </TwoUp>
      ) : stageEmpty ? <EmptyStage /> : (
        <ParticipantGrid
          participants={p.stageHere}
          showSelf={p.showSelf}
          renderTileActions={b.renderTileActions}
          looks={b.looks}
          localStream={p.localStream}
          localScreenStream={p.localScreenStream}
          user={p.user}
          isHost={p.canRun}
          isScreenSharing={p.isScreenSharing}
          isCameraOn={p.isCameraOn}
          isMicOn={p.isMicOn}
          hasRaisedHand={p.hasRaisedHand}
          showInviteCard={p.showInviteCard}
          participantReactions={reactions}
          onReactionComplete={remove}
          onHideInviteCard={hideInvite}
          sessionId={sessionId}
        />
      )}
    </>
  );
}

/**
 * The stage column's top part: state line, notices, whiteboard, program or
 * grid, teleprompter. Memoized; everything it is handed is stable while
 * unchanged, and the fast-changing pieces (whiteboard strokes, program marks,
 * levels, the prompter's position) are read below it, not passed in.
 */
export const HostStage = memo(function HostStage(props: HostStageProps) {
  const { role, backstage: b, setPanel } = props;
  const canRun = role !== 'guest';
  const colors = useMemo(() => boardColors(b.liveScene?.brand?.colors), [b.liveScene?.brand?.colors]);
  const openHealth = useCallback(() => setPanel('health'), [setPanel]);
  const t = props.teleprompter;
  return (
    // The stage sits on a grey panel with its state line above it (StreamYard, Riverside producer mode).
    <section aria-label="Stage" className={`flex min-h-0 flex-1 flex-col ${canRun ? 'md:rounded-[24px] md:bg-[#F6F7F8] md:p-3' : ''}`}>
      {canRun && <Header {...props} canRun={canRun} />}
      <div className="relative min-h-0 flex-1">
        <GuestBackstage
          place={role === 'guest' ? b.place : null}
          hostName={b.hostName}
          talkingWith={role === 'guest' ? b.talk?.name ?? null : null}
          localStream={props.localStream}
          isCameraOn={props.isCameraOn}
        />
        <StageRecordingNotice socket={props.socket} sessionId={props.sessionId} recording={props.isRecording} role={role} place={b.place} />
        {canRun && props.panel !== 'health' && <HealthNotice alerts={props.healthAlerts ?? NO_ALERTS} onOpen={openHealth} />}
        <RecordCountdown onCancel={canRun ? props.cancelCountdown : undefined} />
        <WhiteboardStage handle={props.board} colors={colors} title={props.sessionName} />
        <StagePicture {...props} canRun={canRun} />
        <Teleprompter isOpen={t.open} onClose={t.onClose} scriptContent={t.script} onEdit={t.onEdit} link={t.link} />
      </div>
    </section>
  );
});
