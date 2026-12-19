'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useHostSession } from '@/hooks/useHostSession';
import { useScriptTeleprompter } from '@/hooks/useScriptTeleprompter';
import { useScreenShare } from '@/hooks/useScreenShare';
import { useStreamHealth } from '@/hooks/useStreamHealth';
import { useBackstage } from '@/components/studio/backstage/useBackstage';
import { useGoLiveRequest } from '@/components/studio/backstage/useGoLiveRequest';
import { useSceneSources } from '@/components/studio/backstage/useSceneSources';
import { useStudioMode } from '@/components/stage/useStudioMode';
import { useUploadingNames } from '@/components/studio/upload/PersonUpload';
import { useGuestRules } from '@/components/studio/GuestRules';
import { useMarks } from '@/components/studio/StudioShortcuts';
import type { StudioPanel } from '@/components/studio/SidebarIconRail';
import { useBreakoutAway } from '@/components/studio/breakouts/useBreakoutAway';
import { useStudioShow } from '@/components/studio/show/useStudioShow';
import { useShowKeys } from '@/components/studio/show/useShowKeys';
import { useProducerSeat } from '@/components/studio/producer/useProducerSeat';
import { useCueCards } from '@/components/studio/cue/useCueCards';
import { useStudioPrompter } from '@/components/studio/prompter/useStudioPrompter';
import { useAttendee, useHandSync } from '@/components/studio/attendee/useAttendee';
import { createBoardStore, type BoardHandle } from '@/components/studio/whiteboard/useWhiteboard';
import { useStudioActions } from '@/contexts/studioStores';
import { useShowScene } from '@/lib/stage/useShow';
import { useRemoteSceneSources } from '@/lib/stage/useRemoteSceneSources';
import { withoutAway } from '@/lib/studio/breakouts';
import { useSpeakerChoice } from './hostViewHooks';
import type { StageView } from './StageHeader';
import { useStudioScenes } from './useStudioScenes';
import { usePreloadPanels } from './lazyPanels';
import type { StudioRole } from './hostViewParts';

/**
 * HostView's hooks, in three groups so each stays short. Their state is what
 * the studio is about (people, stage, scenes, take); the fast-changing parts
 * (whiteboard strokes, program marks, levels, prompter position) are not here:
 * they live in stores read by the components that draw them.
 */

/** The session, backstage, scenes, crew tools, whiteboard store and the host's scene sources. */
export function useHostCore(sessionId: string, role: StudioRole) {
  const canRun = role !== 'guest';
  const isProducer = role === 'producer';
  const session = useHostSession(sessionId, role);
  const { user, isJoined, participants, socket, isRecording, localStream, localMicStream, isCameraOn, isMicOn, showToast, connectionState } = session;
  const backstage = useBackstage({ sessionId, socket, role, user, participants, isRecording, localStream, localMicStream, isCameraOn, isMicOn });
  const stillUploading = useUploadingNames(participants);
  // Scenes only when a stream or the finished show is made, or a setup is chosen to go live (lib/studio/sceneVisibility.ts).
  const scenes = useStudioScenes(sessionId, role, backstage.liveScene, isRecording);
  // The host's own scene sources (webcams, mics, a screen) go into the stream while they are on stage.
  const { getRoom, watchSceneSources } = useStudioActions();
  const cue = useCueCards({ socket, sessionId, participants, canSend: canRun });
  // Rehearsal, hand queue, Mute all, Spotlight, Presenter (components/studio/attendee/).
  const attendee = useAttendee({ socket, sessionId });
  useHandSync({ socket, sessionId, me: backstage.me, up: session.hasRaisedHand, toggle: session.toggleRaiseHand });
  // The shared whiteboard (tracker web-whiteboard): its strokes live in a store read by the board's own components.
  const [boardStore] = useState(createBoardStore);
  const board = useMemo<BoardHandle>(() => ({ store: boardStore, socket, sessionId, me: backstage.me, role }), [boardStore, socket, sessionId, backstage.me, role]);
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
  const cameraOffDevice = isCameraOn ? null : callCamDevice.current;
  const sceneSources = useSceneSources({ getRoom, scene: backstage.liveScene?.active ?? null, enabled: role === 'host' && isJoined && backstage.place === 'stage', cameraOffDevice });
  // The live show (Show panel): drawn over the on-air scene here and on the stream, never saved into it.
  const showCtl = useStudioShow({ sessionId, room: isJoined ? getRoom() : null, socket, canRun, notify: (m) => showToast('warning', m, 4000) });
  const onAirScene = useShowScene(backstage.liveScene?.active ?? null, showCtl.show, showCtl.offset, showCtl.moment, showCtl.alert);
  return { session, backstage, stillUploading, scenes, getRoom, watchSceneSources, cue, attendee, board, producer, studio, cameraOffDevice, sceneSources, showCtl, onAirScene };
}

type Core = ReturnType<typeof useHostCore>;

/** Marks, the script and prompter, screen share with the guest rules, scene and show keys. */
export function useHostControls(sessionId: string, role: StudioRole, core: Core) {
  const canRun = role !== 'guest';
  const { session, backstage, scenes, showCtl } = core;
  const { socket, isRecording, user, showToast, participants } = session;
  const sceneList = backstage.liveScene?.scenes;
  const sceneKeys = useMemo(() => (canRun && scenes.vis.scenesTab ? (sceneList ?? []).flatMap((x) => (x.hotkey ? [x.hotkey.toLowerCase()] : [])) : []), [canRun, scenes.vis.scenesTab, sceneList]);
  useShowKeys({ enabled: canRun && session.isJoined, show: showCtl.show, sceneKeys, run: showCtl.run });
  const marks = useMarks({ socket, sessionId, isRecording, canRun, userId: user?.id, notify: (t, m) => showToast(t, m, 3000) });
  // The host's saves tell shared readers to fetch the script again (prompter/useStudioPrompter).
  const scriptSavedRef = useRef<() => void>(() => undefined);
  const script = useScriptTeleprompter(sessionId, () => scriptSavedRef.current());
  const { handleOpenTeleprompter } = script;
  const openTeleprompter = useCallback(() => handleOpenTeleprompter(() => undefined, () => undefined), [handleOpenTeleprompter]);
  const prompter = useStudioPrompter({ socket, sessionId, role, me: backstage.me, participants, isOpen: script.showTeleprompter, open: openTeleprompter, onSavedRef: scriptSavedRef });
  const share = useScreenShare({ socket, contextStartScreenShare: session.contextStartScreenShare, contextStopScreenShare: session.contextStopScreenShare, showToast });
  const guestRules = useGuestRules({
    role, socket, sessionId, me: backstage.me, isMicOn: session.isMicOn, isScreenSharing: session.contextIsScreenSharing,
    toggleMic: session.toggleMic, startScreenShare: share.startScreenShare, stopScreenShare: share.stopScreenShare, notify: (m) => showToast('info', m, 5000),
  });
  const g = guestRules;
  const rulesPanel = useMemo(() => ({ rules: g.rules, setRule: g.setRule, mayUnmute: g.mayUnmute, askUnmute: g.askUnmute, canChat: g.can.chat }), [g.rules, g.setRule, g.mayUnmute, g.askUnmute, g.can.chat]);
  return { sceneKeys, marks, script, openTeleprompter, prompter, share, guestRules, rulesPanel };
}

/** The view's own state: stage view, panels, dialogs, health, the producer's program sources, breakouts. */
export function useHostLayout(sessionId: string, role: StudioRole, core: Core) {
  const canRun = role !== 'guest';
  const isProducer = role === 'producer';
  const isHost = role === 'host';
  const { session, backstage, sceneSources } = core;
  const { socket, isJoined, participants } = session;
  // Hide-self-view (Jitsi #8477, 25 reactions: a top 'Zoom fatigue' fix). You stay on stage for everyone else.
  const [selfViewHidden, setSelfViewHidden] = useState(false);
  // Program (the on-air scene, as viewers see it) or People (the plain grid). People by default (owner, 2026-11-24);
  // once a composed picture is really being made the stage turns to Program by itself, so graphics are never fired
  // blind (StreamYard: banners land on the canvas the host is looking at). A choice the person made always wins.
  const [stageView, setView] = useState<StageView>('people');
  const picked = useRef(false);
  const setStageView = useCallback<Dispatch<SetStateAction<StageView>>>((v) => { picked.current = true; setView(v); }, []);
  const autoProgram = canRun && core.scenes.composing && core.scenes.vis.streamToggle;
  useEffect(() => { if (autoProgram && !picked.current) setView('program'); }, [autoProgram]);
  const [showInvitePeople, setShowInvitePeople] = useState(false);
  const [showStudioSettings, setShowStudioSettings] = useState(false);
  const [showLiveStreamPanel, setShowLiveStreamPanel] = useState(false);
  const openGoLive = useCallback(() => setShowLiveStreamPanel(true), []);
  const requestedSetup = useGoLiveRequest({ socket, isHost, hostId: backstage.hostId, liveSetupId: backstage.liveScene?.chosen ? backstage.liveScene.setupId : undefined, sessionId, onOpenGoLive: openGoLive });
  const [showInviteCard, setShowInviteCard] = useState(true);
  // One panel slot on the right: opening one closes the other (HostPanels).
  const [panel, setPanel] = useState<StudioPanel | null>(null);
  // Stream health for the host and producers (components/studio/health).
  const streamHealth = useStreamHealth(sessionId, canRun && isJoined);
  // A producer draws the host's scene sources from the room (the stream renderer's tracks), so their Stream view matches the stream.
  const hostSources = useRemoteSceneSources({ getRoom: core.getRoom, watch: core.watchSceneSources, hostId: backstage.hostId, enabled: isProducer && isJoined && (stageView === 'program' || panel === 'stream') });
  const programSources = isProducer ? hostSources : sceneSources.streams;
  const speaker = useSpeakerChoice(session.localStream);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  usePreloadPanels(isJoined && canRun);
  // Guests away in breakout rooms have no video here: no empty tiles for them (People says "In <Room>").
  const away = useBreakoutAway(sessionId);
  const stageHere = useMemo(() => withoutAway(backstage.onStage, away), [backstage.onStage, away]);
  // Reset invite card when participants join
  useEffect(() => { if (participants.size > 0) setShowInviteCard(true); }, [participants.size]);
  return {
    selfViewHidden, setSelfViewHidden, stageView, setStageView,
    showInvitePeople, setShowInvitePeople, showStudioSettings, setShowStudioSettings, showLiveStreamPanel, setShowLiveStreamPanel, openGoLive,
    requestedSetup, showInviteCard, setShowInviteCard, panel, setPanel, streamHealth, programSources, speaker,
    showReactionPicker, setShowReactionPicker, away, stageHere,
  };
}
