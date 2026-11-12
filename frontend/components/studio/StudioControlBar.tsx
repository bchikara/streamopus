'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Socket } from 'socket.io-client';

import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import ConnectionIndicator from '@/components/studio/ConnectionIndicator';
import { useConfirm } from '@/components/cue/ConfirmDialog';
import { RecordOptions } from '@/components/studio/RecordOptions';
import { ConnectionQuality, ConnectionState } from '@/lib/connection/types';
import {
  Mic, Video, Smile, Hand, FileText, PhoneOff,
  ArrowLeft, Play, Zap,
  Monitor, MonitorOff, Volume2, ChevronDown,
} from 'lucide-react';

/**
 * What a guest sees about recording (Riverside pattern: everyone on camera
 * knows when they are being recorded). Not a control: only the host or a
 * producer starts and stops it. Announced to screen readers when it changes.
 */
function GuestRecIndicator({ isRecording }: { isRecording: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors ${
        isRecording ? 'bg-cue-danger text-white' : 'bg-white/[0.06] text-cue-muted'
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${isRecording ? 'animate-pulse bg-white' : 'bg-cue-faint'}`} aria-hidden="true" />
      {isRecording ? 'Recording' : 'Not recording'}
    </div>
  );
}

interface StudioControlBarProps {
  isHost: boolean;
  /** Host and producer run the recording; guests only see that it is on. */
  canRecord: boolean;
  sessionId: string;
  // Recording
  isRecording: boolean;
  isRecordingTransitioning: boolean;
  recordingDuration: number;
  onStartRecording: () => void;
  onStopRecording: () => void;
  // Media controls
  isMicOn: boolean;
  isCameraOn: boolean;
  hasRaisedHand: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleRaiseHand: () => void;
  // Speaker
  showSpeakerMenu: boolean;
  setShowSpeakerMenu: (v: boolean) => void;
  audioOutputDevices: MediaDeviceInfo[];
  selectedSpeaker: string;
  onSelectSpeaker: (deviceId: string) => void;
  // Reactions
  showReactionPicker: boolean;
  setShowReactionPicker: (v: boolean) => void;
  onSendReaction: (emoji: string) => void;
  // Script
  showScriptMenu: boolean;
  setShowScriptMenu: (v: boolean) => void;
  showScriptEditor: boolean;
  setShowScriptEditor: (v: boolean) => void;
  showTeleprompter: boolean;
  setShowTeleprompter: (v: boolean) => void;
  onOpenTeleprompter: () => void;
  // Screen share
  isScreenSharing: boolean;
  showShareMenu: boolean;
  setShowShareMenu: (v: boolean) => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
  onShowToast: (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;
  // Connection
  connectionQuality: string;
  connectionState: string;
  connectionMetrics: { rtt: number; packetLoss: number; bitrate: number } | null;
  // Session end
  socket: Socket | null;
  leaveSession: () => void;
}

export function StudioControlBar({
  isHost, canRecord, sessionId,
  isRecording, isRecordingTransitioning, recordingDuration,
  onStartRecording, onStopRecording,
  isMicOn, isCameraOn, hasRaisedHand,
  onToggleMic, onToggleCamera, onToggleRaiseHand,
  showSpeakerMenu, setShowSpeakerMenu, audioOutputDevices, selectedSpeaker, onSelectSpeaker,
  showReactionPicker, setShowReactionPicker, onSendReaction,
  showScriptMenu, setShowScriptMenu, showScriptEditor, setShowScriptEditor,
  showTeleprompter, setShowTeleprompter, onOpenTeleprompter,
  isScreenSharing, showShareMenu, setShowShareMenu, onStartScreenShare, onStopScreenShare, onShowToast,
  connectionQuality, connectionState, connectionMetrics,
  socket, leaveSession,
}: StudioControlBarProps) {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();

  return (
    <div className="h-20 px-8 pb-6 flex items-center justify-center">
      {dialog}
      <div className="flex items-center gap-2.5 bg-cue-surface/80 backdrop-blur-xl px-5 py-2.5 rounded-full border border-white/[0.08] shadow-cue-panel">
        {!canRecord && <GuestRecIndicator isRecording={isRecording} />}
        {canRecord && (
          <button
            onClick={isRecording ? onStopRecording : onStartRecording}
            disabled={isRecordingTransitioning}
            className={`px-5 py-2.5 rounded-full font-semibold text-white text-sm flex items-center gap-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
              isRecordingTransitioning ? 'bg-cue-raised cursor-not-allowed opacity-50' : 'bg-cue-danger hover:bg-cue-danger/90'
            }`}
            title={isRecordingTransitioning ? 'Processing...' : isRecording ? 'Stop Recording' : 'Start Recording'}
          >
            {!isRecording && !isRecordingTransitioning && (
              <span className="w-2.5 h-2.5 rounded-full bg-white" />
            )}
            {isRecording && !isRecordingTransitioning && (
              <span className="font-mono text-xs font-semibold tabular-nums px-2 py-0.5 rounded bg-black/20 text-white/95">
                {(() => {
                  const seconds = Math.floor(recordingDuration / 1000);
                  const hours = Math.floor(seconds / 3600);
                  const minutes = Math.floor((seconds % 3600) / 60);
                  const secs = seconds % 60;
                  return hours > 0
                    ? `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
                    : `${minutes}:${secs.toString().padStart(2, '0')}`;
                })()}
              </span>
            )}
            {isRecordingTransitioning && <div className="w-2 h-2 rounded-full bg-white animate-spin"></div>}
            <span>{isRecordingTransitioning ? 'Processing...' : isRecording ? 'Recording' : 'Record'}</span>
          </button>
        )}
        {canRecord && <RecordOptions sessionId={sessionId} isRecording={isRecording} socket={socket} onShowToast={onShowToast} />}

        <button
          onClick={onToggleMic}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${isMicOn ? 'bg-white/10 hover:bg-white/20 text-cue-text' : 'bg-cue-danger hover:bg-cue-danger/90 text-white'}`}
          title={isMicOn ? 'Mute' : 'Unmute'}
        >
          <Mic className="w-5 h-5" />
        </button>

        <button
          onClick={onToggleCamera}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${isCameraOn ? 'bg-white/10 hover:bg-white/20 text-cue-text' : 'bg-cue-danger hover:bg-cue-danger/90 text-white'}`}
          title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
        >
          <Video className="w-5 h-5" />
        </button>

        <div className="relative speaker-menu-container">
          <button
            onClick={() => setShowSpeakerMenu(!showSpeakerMenu)}
            className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-cue-text transition-all"
            title="Audio settings"
          >
            <Volume2 className="w-5 h-5" />
          </button>
          {showSpeakerMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-cue-overlay/95 backdrop-blur-xl border border-white/[0.08] rounded-cue shadow-cue-panel w-[200px] overflow-hidden z-50">
              <div className="max-h-64 overflow-y-auto py-1">
                {audioOutputDevices.length === 0 ? (
                  <div className="p-4 text-center text-cue-muted text-xs">No audio output devices found</div>
                ) : (
                  audioOutputDevices.map((device) => (
                    <button
                      key={device.deviceId}
                      onClick={() => onSelectSpeaker(device.deviceId)}
                      className={`w-full px-3 py-2 text-left hover:bg-white/10 transition-all flex items-center gap-2 ${selectedSpeaker === device.deviceId ? 'bg-cue-lime/15 text-cue-lime' : 'text-cue-text'}`}
                    >
                      <Volume2 className="w-3 h-3 flex-shrink-0" />
                      <p className="text-xs font-medium truncate">{device.label || `Speaker ${device.deviceId.slice(0, 8)}`}</p>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="relative">
          <button
            onClick={() => setShowReactionPicker(!showReactionPicker)}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${showReactionPicker ? 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg' : 'bg-white/10 hover:bg-white/20 text-cue-text'}`}
            title="Reactions"
          >
            <Smile className="w-5 h-5" />
          </button>
          <EmojiReactionPicker
            isOpen={showReactionPicker}
            onClose={() => setShowReactionPicker(false)}
            onSelectEmoji={onSendReaction}
          />
        </div>

        <button
          onClick={onToggleRaiseHand}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${hasRaisedHand ? 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg' : 'bg-white/10 hover:bg-white/20 text-cue-text'}`}
          title={hasRaisedHand ? 'Lower hand' : 'Raise hand'}
        >
          <Hand className="w-5 h-5" />
        </button>

        <div className="relative script-menu-container">
          <button
            onClick={() => setShowScriptMenu(!showScriptMenu)}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${showScriptEditor || showTeleprompter ? 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg' : 'bg-white/10 hover:bg-white/20 text-cue-text'}`}
            title="Script"
          >
            <FileText className="w-5 h-5" />
          </button>
          {showScriptMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-cue-overlay/95 backdrop-blur-xl border border-white/[0.08] rounded-cue shadow-cue-panel w-[220px] overflow-hidden z-50">
              <div className="py-1">
                <button
                  onClick={() => {
                    if (showTeleprompter) setShowTeleprompter(false);
                    setShowScriptEditor(!showScriptEditor);
                    setShowScriptMenu(false);
                  }}
                  className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${showScriptEditor ? 'bg-cue-lime/15 text-cue-text hover:bg-cue-lime/20' : 'text-cue-text hover:bg-white/10'}`}
                >
                  <FileText className="w-5 h-5 flex-shrink-0" />
                  <span className="text-sm font-medium">Script</span>
                  {showScriptEditor && <div className="ml-auto w-2 h-2 rounded-full bg-cue-lime" />}
                </button>
                <button
                  onClick={() => { onOpenTeleprompter(); setShowScriptMenu(false); }}
                  className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${showTeleprompter ? 'bg-cue-lime/15 text-cue-text hover:bg-cue-lime/20' : 'text-cue-text hover:bg-white/10'}`}
                >
                  <div className="relative flex items-center gap-3 flex-1">
                    <Play className="w-5 h-5 flex-shrink-0" />
                    <span className="text-sm font-medium">Present with Teleprompter</span>
                    <div className="ml-auto flex items-center gap-2">
                      {showTeleprompter && <div className="w-2 h-2 rounded-full bg-cue-lime" />}
                      <div className="w-6 h-6 rounded-full bg-cue-success/20 flex items-center justify-center">
                        <Zap className="w-3 h-3 text-cue-success" />
                      </div>
                    </div>
                  </div>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="relative share-menu-container">
          <button
            onClick={() => setShowShareMenu(!showShareMenu)}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${isScreenSharing ? 'bg-cue-lime hover:bg-cue-lime/90 text-cue-bg' : 'bg-white/10 hover:bg-white/20 text-cue-text'}`}
            title="Share content"
          >
            {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <Monitor className="w-5 h-5" />}
          </button>
          {showShareMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-cue-overlay/95 backdrop-blur-xl border border-white/[0.08] rounded-cue shadow-cue-panel w-[220px] overflow-hidden z-50">
              <div className="py-1">
                <button
                  onClick={() => { if (isScreenSharing) { onStopScreenShare(); } else { onStartScreenShare(); } setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-cue-text"
                >
                  {isScreenSharing
                    ? <><MonitorOff className="w-5 h-5 flex-shrink-0 text-cue-lime" /><span className="text-sm font-medium">Stop Screen Share</span></>
                    : <><Monitor className="w-5 h-5 flex-shrink-0" /><span className="text-sm font-medium">Screen Share</span></>
                  }
                </button>
                <button
                  onClick={() => { onShowToast('info', 'Presentation mode coming soon', 2000); setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-cue-muted"
                >
                  <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                  </svg>
                  <div className="flex-1">
                    <span className="text-sm font-medium">Presentation</span>
                    <span className="text-xs text-cue-faint block">Coming soon</span>
                  </div>
                </button>
                <button
                  onClick={() => { onShowToast('info', 'Additional sources coming soon', 2000); setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-cue-muted"
                >
                  <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  <div className="flex-1">
                    <span className="text-sm font-medium">Other Sources</span>
                    <span className="text-xs text-cue-faint block">HDMI, Camera, etc.</span>
                  </div>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-3 border-l border-white/10">
          <ConnectionIndicator
            quality={connectionQuality as ConnectionQuality}
            state={connectionState as ConnectionState}
            rtt={connectionMetrics?.rtt || 0}
            packetLoss={connectionMetrics?.packetLoss || 0}
            bitrate={connectionMetrics?.bitrate || 0}
            showDetails={false}
            showLabel={false}
            size="md"
          />
        </div>

        {isHost && (
          <EndDropdown sessionId={sessionId} socket={socket} leaveSession={leaveSession} router={router} showToast={onShowToast} />
        )}

        {!isHost && (
          <button
            onClick={async () => {
              const ok = await confirm({
                title: 'Leave this session?',
                body: 'The session continues without you. Anything you’ve recorded keeps uploading.',
                confirmLabel: 'Leave',
                tone: 'neutral',
              });
              if (ok) {
                leaveSession();
                router.push('/dashboard');
              }
            }}
            className="flex items-center gap-2 px-4 h-12 rounded-full bg-cue-danger hover:bg-cue-danger/90 text-white transition-all"
            title="Leave session"
          >
            <PhoneOff className="w-5 h-5" />
            <span className="font-medium text-sm">Leave</span>
          </button>
        )}
      </div>
    </div>
  );
}

function EndDropdown({ sessionId, socket, leaveSession, router, showToast }: {
  sessionId: string;
  socket: Socket | null;
  leaveSession: () => void;
  router: ReturnType<typeof useRouter>;
  showToast: (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { confirm, dialog } = useConfirm();

  return (
    <div className="relative" ref={ref}>
      {dialog}
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-3 h-12 rounded-full bg-cue-danger hover:bg-cue-danger/90 text-white transition-all"
        title="End session options"
      >
        <PhoneOff className="w-5 h-5" />
        <ChevronDown className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-2 w-48 bg-cue-overlay/95 backdrop-blur-xl border border-white/[0.08] rounded-cue-lg shadow-cue-panel overflow-hidden animate-slide-up z-50">
          <button
            onClick={async () => {
              setOpen(false);
              const ok = await confirm({
                title: 'Leave this session?',
                body: 'Everyone else stays in the room. Anything you’ve recorded keeps uploading.',
                confirmLabel: 'Leave',
                tone: 'neutral',
              });
              if (ok) {
                leaveSession();
                router.push('/dashboard');
              }
            }}
            className="w-full px-4 py-3 text-left text-cue-text hover:bg-white/10 transition-all flex items-center gap-3 border-b border-white/[0.08]"
          >
            <ArrowLeft className="w-4 h-4" />
            <div>
              <div className="font-medium text-sm">Leave</div>
              <div className="text-xs text-cue-muted">Session continues</div>
            </div>
          </button>
          <button
            onClick={async () => {
              setOpen(false);
              const ok = await confirm({
                title: 'End this session?',
                body: 'This closes the room for everyone and stops any recording in progress. Footage already captured keeps uploading.',
                confirmLabel: 'End session',
              });
              if (ok) {
                socket?.emit('end-session', sessionId);
                leaveSession();
                router.push('/dashboard');
                showToast('success', 'Session ended for all participants');
              }
            }}
            className="w-full px-4 py-3 text-left text-cue-danger hover:bg-cue-danger/10 transition-all flex items-center gap-3"
          >
            <PhoneOff className="w-4 h-4" />
            <div>
              <div className="font-medium text-sm">End for All</div>
              <div className="text-xs text-cue-danger/70">Ends for everyone</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
