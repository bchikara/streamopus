'use client';

import { createPortal } from 'react-dom';
import { StudioSceneEditor } from '@/components/stage/StudioSceneEditor';
import { memo, useCallback, useEffect, useMemo, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { Socket } from 'socket.io-client';
import { resolveUserId, resolveUserName } from '@/lib/auth/user';
import { SceneList } from '@/components/stage/SceneStrip';
// Each side panel in its own error boundary (guardedPanels.ts, PanelBoundary.tsx).
import { ChatSidebar, MediaSidebar, ParticipantsSidebar, ScriptEditorPanel, StreamHealthPanel, StreamPreviewPanel } from './guardedPanels';
import type { useStudioMode } from '@/components/stage/useStudioMode';
import { SidebarIconRail, type StudioPanel } from '@/components/studio/SidebarIconRail';
import { PersonControls } from '@/components/studio/attendee/PersonControls';
import { PresenterGrants } from '@/components/studio/presenter/PresenterGrants';
import { ChatCueOffer } from '@/components/studio/cue/ChatCueOffer';
import type { CueCards } from '@/components/studio/cue/useCueCards';
import { useInteract } from '@/components/studio/interact/useInteract';
import type { useSceneSources } from '@/components/studio/backstage/useSceneSources';
import type { Backstage } from '@/components/studio/backstage/useBackstage';
import type { useStudioShow } from '@/components/studio/show/useStudioShow';
import type { BoardHandle } from '@/components/studio/whiteboard/useWhiteboard';
import type { useStreamHealth } from '@/hooks/useStreamHealth';
import { useParticipants, useParticipantsSelector } from '@/contexts/studioStores';
import type { StudioParticipant } from '@/contexts/studioTypes';
import type { GuestCan } from '@/lib/studio/routing';
import type { PersonAction } from '@/lib/studio/attendeeControls';
import type { ProgramInput } from '@/components/stage/programTiles';
import type { Scene } from '@/lib/stage/scene';
import { AudiencePane } from '@/components/studio/streamChat/AudiencePane';
import { VoicePanel } from '@/components/studio/voice/VoicePanel';
import { useLiveSoundReporter } from '@/components/studio/voice/useLiveSound';
import { AudiencePanel, InteractPanel, LiveTranscriptPanel, MixerPanel, ShowPanel, WhiteboardPanel } from './lazyPanels';
import type { StudioRole } from './hostViewParts';

type User = Parameters<typeof resolveUserId>[0] & { name?: string; email?: string };

export interface HostPanelsProps {
  sessionId: string;
  role: StudioRole;
  socket: Socket | null;
  user: User | null;
  sessionName: string;
  panel: StudioPanel | null;
  setPanel: Dispatch<SetStateAction<StudioPanel | null>>;
  script: {
    open: boolean; setOpen: (open: boolean) => void; editorRef: RefObject<HTMLDivElement | null>; fontSize: number;
    onChange: () => void; onDecrease: () => void; onIncrease: () => void; onFormat: (command: string) => void; openTeleprompter: () => void;
  };
  isMicOn: boolean;
  isCameraOn: boolean;
  isRecording: boolean;
  onInvite: () => void;
  muteAll: () => void;
  runPerson: (action: PersonAction, userId: string) => void;
  liveNow: boolean;
  guestRules: { rules: GuestCan; setRule: (key: keyof GuestCan, on: boolean) => void; mayUnmute: string[]; askUnmute: (userId: string) => void; canChat: boolean };
  cue: CueCards;
  away: ReadonlyMap<string, string>;
  sceneKeys: string[];
  scenesTab: boolean;
  /** The chosen scene is really going out: the scene list says On air, else Ready. */
  sceneOnAir: boolean;
  backstage: Backstage;
  me: ProgramInput['me'];
  onAirScene: Scene | null;
  programSources: Map<string, MediaStream> | undefined;
  programOn: boolean;
  studio: ReturnType<typeof useStudioMode>;
  sceneSources: ReturnType<typeof useSceneSources>;
  showCtl: ReturnType<typeof useStudioShow>;
  board: BoardHandle;
  streamHealth: ReturnType<typeof useStreamHealth>;
}

type HealthGuest = { id: string; name: string; quality: StudioParticipant['connectionQuality'] };
const healthGuests = (all: ReadonlyMap<string, StudioParticipant>): HealthGuest[] =>
  [...all.values()].filter((p) => p.role === 'guest').map((p) => ({ id: p.userId, name: p.userName, quality: p.connectionQuality }));
const sameGuests = (a: HealthGuest[], b: HealthGuest[]) => a.length === b.length && a.every((g, i) => g.id === b[i].id && g.name === b[i].name && g.quality === b[i].quality);

/** Stream health with each guest's link, read from the participants store (only a name or link change re-renders it). */
function HealthPanel({ isOpen, onClose, state }: { isOpen: boolean; onClose: () => void; state: ReturnType<typeof useStreamHealth> }) {
  const guests = useParticipantsSelector(healthGuests, sameGuests);
  return <StreamHealthPanel isOpen={isOpen} onClose={onClose} state={state} guests={guests} />;
}

/** Who may advance slides; needs everyone, so it reads the store itself. */
function LiveGrants({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  return <PresenterGrants socket={socket} sessionId={sessionId} participants={useParticipants()} />;
}

/** The Stream panel: the program preview, the next scene, and the scene list. */
function StreamPanel({ p, onClose }: { p: HostPanelsProps; onClose: () => void }) {
  const { backstage: b, studio } = p;
  const live = b.liveScene;
  // The scene editor opens over the studio (StudioSceneEditor), for the host and producers alike.
  const [editing, setEditing] = useState(false);
  const closeEditor = useCallback(() => setEditing(false), []);
  return (
    <>
    {editing && live && createPortal(<StudioSceneEditor sessionId={p.sessionId} socket={p.socket} scene={live} liveNow={p.liveNow} isRecording={p.isRecording} nextId={studio.next} streams={p.programSources} onClose={closeEditor} />, document.body)}
    <StreamPreviewPanel
      isOpen={p.panel === 'stream'} onClose={onClose}
      onStage={b.onStage} stageOrder={b.stageOrder} looks={b.looks} onSwap={b.swapSeats} onLook={b.setLook}
      me={p.me} hostId={b.hostId} scene={p.onAirScene} brand={live?.brand} sources={p.programSources}
      next={studio.next ? live?.scenes.find((x) => x.id === studio.next) ?? null : null}
      nextBy={studio.by} onTransition={studio.transition} programOnStage={p.programOn}
    >
      <SceneList scene={live} socket={p.socket} sessionId={p.sessionId} canEdit={p.role === 'host'} onAir={p.sceneOnAir} screen={p.role === 'host' ? p.sceneSources : undefined} studio={studio} onEdit={() => setEditing(true)} />
    </StreamPreviewPanel>
    </>
  );
}

/** The Show panel, fed the program (its monitor and the people on stage) and the scenes for its on-air bar. */
function ShowPanelSlot({ p, onClose }: { p: HostPanelsProps; onClose: () => void }) {
  const { backstage: b, socket, sessionId, studio } = p;
  const live = b.liveScene;
  const feed = useMemo(() => ({ scene: p.onAirScene, brand: live?.brand, sources: p.programSources, onStage: b.onStage, stageOrder: b.stageOrder, looks: b.looks, me: p.me, hostId: b.hostId }),
    [p.onAirScene, live?.brand, p.programSources, b.onStage, b.stageOrder, b.looks, p.me, b.hostId]);
  const scenes = useMemo(() => ({ scene: live ?? null, socket, sessionId, studio }), [live, socket, sessionId, studio]);
  return <ShowPanel isOpen={p.panel === 'show'} onClose={onClose} studio={p.showCtl} feed={feed} scenes={scenes} notify={p.showCtl.notify} />;
}

/** People: everyone in the room, hands, guest rules and per-person controls. */
function PeoplePanel({ p, onClose }: { p: HostPanelsProps; onClose: () => void }) {
  const canRun = p.role !== 'guest';
  const isHost = p.role === 'host';
  const { runPerson, liveNow, role } = p;
  const personControls = useCallback((x: StudioParticipant): ReactNode => (
    <PersonControls userId={x.userId} name={x.userName || 'Guest'} targetRole={x.role ?? 'guest'} viewer={role} live={liveNow} onAction={runPerson} />
  ), [role, liveNow, runPerson]);
  const g = p.guestRules;
  return (
    <ParticipantsSidebar
      isOpen={p.panel === 'people'} onClose={onClose} isHost={isHost} role={role} user={p.user}
      isMicOn={p.isMicOn} isCameraOn={p.isCameraOn} onInvite={p.onInvite}
      onMuteAll={canRun ? p.muteAll : undefined}
      onPersonAction={canRun ? runPerson : undefined}
      personControls={canRun ? personControls : undefined}
      guestRules={canRun ? { rules: g.rules, onChange: g.setRule, mayUnmute: g.mayUnmute, onAskUnmute: g.askUnmute } : undefined}
      onCue={canRun ? p.cue.open : undefined}
      roleMenu={isHost ? { sessionId: p.sessionId, isRecording: p.isRecording } : undefined}
      extra={canRun ? <LiveGrants socket={p.socket} sessionId={p.sessionId} /> : undefined}
      away={p.away}
    />
  );
}

/**
 * The right side: the one open panel (docked) and the icon rail. Memoized;
 * the interaction hook (polls and Q&A) lives here, not in HostView, so a new
 * vote re-renders the panels and not the stage.
 */
export const HostPanels = memo(function HostPanels(p: HostPanelsProps) {
  const { panel, setPanel, script, sessionId, socket, cue } = p;
  const canRun = p.role !== 'guest';
  const interact = useInteract(socket, sessionId);
  // Tells the crew what this browser's mic chain runs, and follows the voice-effect permission (components/studio/voice).
  useLiveSoundReporter(socket, sessionId, p.role);
  // One panel slot on the right: opening one closes the other.
  const closePanel = useCallback(() => setPanel(null), [setPanel]);
  const { setOpen: setScriptOpen } = script;
  const togglePanel = useCallback((next: StudioPanel) => { setScriptOpen(false); setPanel((cur) => (cur === next ? null : next)); }, [setPanel, setScriptOpen]);
  useEffect(() => { if (script.open) setPanel(null); }, [script.open, setPanel]);
  const closeScript = useCallback(() => setScriptOpen(false), [setScriptOpen]);
  const cueOffer = useCallback((input: string, clear: () => void) => <ChatCueOffer cue={cue} input={input} clear={clear} />, [cue]);
  // Combined stream chat from every destination (components/studio/streamChat).
  const audiencePane = useCallback(() => <AudiencePane socket={socket} sessionId={sessionId} />, [socket, sessionId]);
  return (
    <>
      <ScriptEditorPanel
        open={script.open} onClose={closeScript} scriptEditorRef={script.editorRef} currentFontSize={script.fontSize}
        onScriptChange={script.onChange} onDecreaseFontSize={script.onDecrease} onIncreaseFontSize={script.onIncrease}
        onApplyFormat={script.onFormat} onOpenTeleprompter={script.openTeleprompter}
      />
      <PeoplePanel p={p} onClose={closePanel} />
      <MediaSidebar isOpen={panel === 'media'} onClose={closePanel} isHost={canRun} sceneKeys={p.sceneKeys} />
      {canRun && <StreamPanel p={p} onClose={closePanel} />}
      {canRun && panel === 'show' && <ShowPanelSlot p={p} onClose={closePanel} />}
      {canRun && <WhiteboardPanel isOpen={panel === 'board'} onClose={closePanel} handle={p.board} title={p.sessionName} />}
      {canRun && <HealthPanel isOpen={panel === 'health'} onClose={closePanel} state={p.streamHealth} />}
      {canRun && <LiveTranscriptPanel isOpen={panel === 'transcript'} onClose={closePanel} socket={socket} sessionId={sessionId} recording={p.isRecording} />}
      {panel === 'sound' && <VoicePanel isOpen onClose={closePanel} socket={socket} sessionId={sessionId} role={p.role === 'guest' ? 'guest' : p.role === 'producer' ? 'producer' : 'host'} me={{ id: resolveUserId(p.user) || '', name: resolveUserName(p.user, 'You') }} recording={p.isRecording} />}
      {canRun && panel === 'mixer' && <MixerPanel isOpen onClose={closePanel} socket={socket} sessionId={sessionId} me={{ id: resolveUserId(p.user) || '', name: resolveUserName(p.user, 'You') }} />}
      <InteractPanel isOpen={panel === 'interact'} onClose={closePanel} interact={interact} crew={canRun} sessionId={sessionId} />
      {canRun && <AudiencePanel isOpen={panel === 'audience'} onClose={closePanel} socket={socket} sessionId={sessionId} live={p.liveNow} />}
      <ChatSidebar
        isOpen={panel === 'chat'} onClose={closePanel} sessionId={sessionId}
        currentUserId={resolveUserId(p.user) || ''} currentUserName={resolveUserName(p.user, 'User')}
        socket={socket} canSend={p.guestRules.canChat}
        cueOffer={canRun ? cueOffer : undefined}
        audience={canRun ? audiencePane : undefined}
        canModerate={canRun}
      />
      <SidebarIconRail canRun={canRun} active={panel} onToggle={togglePanel} showScenes={p.scenesTab} />
    </>
  );
});
