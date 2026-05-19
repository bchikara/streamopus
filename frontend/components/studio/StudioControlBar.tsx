'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Socket } from 'socket.io-client';

import EmojiReactionPicker from '@/components/studio/EmojiReactionPicker';
import ConnectionIndicator from '@/components/studio/ConnectionIndicator';
import { ConnectionQuality, ConnectionState } from '@/lib/connection/types';
import {
  Mic, MicOff, Video, Smile, Hand, FileText, PhoneOff,
  ArrowLeft, Play, Zap, Bold, Italic, Underline,
  Monitor, MonitorOff, Volume2, ChevronDown,
} from 'lucide-react';

interface StudioControlBarProps {
  isHost: boolean;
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
  isHost, sessionId,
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
  const endDropdownRef = useRef<HTMLDivElement>(null);
  const showEndDropdownRef = useRef(false);
  const [showEndDropdown, setShowEndDropdownState] = [
    showEndDropdownRef.current,
    (v: boolean) => { showEndDropdownRef.current = v; },
  ];

  return (
    <div className="h-24 px-8 pb-6 flex items-center justify-center">
      <div className="flex items-center gap-3 bg-[#2a2d45]/80 backdrop-blur-xl px-6 py-3 rounded-full border border-white/10 shadow-2xl">
        {isHost && (
          <button
            onClick={isRecording ? onStopRecording : onStartRecording}
            disabled={isRecordingTransitioning}
            className={`px-6 py-3 rounded-full font-semibold text-white text-sm flex items-center gap-3 transition-all ${
              isRecordingTransitioning ? 'bg-gray-600 cursor-not-allowed opacity-50' : 'bg-red-600 hover:bg-red-700'
            }`}
            title={isRecordingTransitioning ? 'Processing...' : isRecording ? 'Stop Recording' : 'Start Recording'}
          >
            {isRecording && !isRecordingTransitioning && (
              <span className="relative font-mono text-xs font-semibold px-2.5 py-1 rounded overflow-hidden">
                <span className="absolute inset-0 bg-white/20 backdrop-blur-md border border-white/30 rounded"></span>
                <span className="absolute inset-0 bg-gradient-to-br from-white/30 to-white/10"></span>
                <span className="relative text-white drop-shadow-lg">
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
              </span>
            )}
            {isRecordingTransitioning && <div className="w-2 h-2 rounded-full bg-white animate-spin"></div>}
            <span>{isRecordingTransitioning ? 'Processing...' : isRecording ? 'Recording' : 'Record'}</span>
          </button>
        )}

        <button
          onClick={onToggleMic}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${isMicOn ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-red-600 hover:bg-red-700 text-white'}`}
          title={isMicOn ? 'Mute' : 'Unmute'}
        >
          <Mic className="w-5 h-5" />
        </button>

        <button
          onClick={onToggleCamera}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${isCameraOn ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-red-600 hover:bg-red-700 text-white'}`}
          title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
        >
          <Video className="w-5 h-5" />
        </button>

        <div className="relative speaker-menu-container">
          <button
            onClick={() => setShowSpeakerMenu(!showSpeakerMenu)}
            className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all"
            title="Audio settings"
          >
            <Volume2 className="w-5 h-5" />
          </button>
          {showSpeakerMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[200px] overflow-hidden z-50">
              <div className="max-h-64 overflow-y-auto py-1">
                {audioOutputDevices.length === 0 ? (
                  <div className="p-4 text-center text-gray-400 text-xs">No audio output devices found</div>
                ) : (
                  audioOutputDevices.map((device) => (
                    <button
                      key={device.deviceId}
                      onClick={() => onSelectSpeaker(device.deviceId)}
                      className={`w-full px-3 py-2 text-left hover:bg-white/10 transition-all flex items-center gap-2 ${selectedSpeaker === device.deviceId ? 'bg-opus-purple-600/20 text-opus-purple-400' : 'text-white'}`}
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
            className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${showReactionPicker ? 'bg-opus-purple-600 hover:bg-opus-purple-700' : 'bg-white/10 hover:bg-white/20'}`}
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
          className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${hasRaisedHand ? 'bg-[#FF6600] hover:bg-[#FF6600]/90' : 'bg-white/10 hover:bg-white/20'}`}
          title={hasRaisedHand ? 'Lower hand' : 'Raise hand'}
        >
          <Hand className="w-5 h-5" />
        </button>

        <div className="relative script-menu-container">
          <button
            onClick={() => setShowScriptMenu(!showScriptMenu)}
            className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${showScriptEditor || showTeleprompter ? 'bg-opus-purple-600 hover:bg-opus-purple-700' : 'bg-white/10 hover:bg-white/20'}`}
            title="Script"
          >
            <FileText className="w-5 h-5" />
          </button>
          {showScriptMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[220px] overflow-hidden z-50">
              <div className="py-1">
                <button
                  onClick={() => {
                    if (showTeleprompter) setShowTeleprompter(false);
                    setShowScriptEditor(!showScriptEditor);
                    setShowScriptMenu(false);
                  }}
                  className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${showScriptEditor ? 'bg-opus-purple-600/20 text-white hover:bg-opus-purple-600/30' : 'text-white hover:bg-white/10'}`}
                >
                  <FileText className="w-5 h-5 flex-shrink-0" />
                  <span className="text-sm font-medium">Script</span>
                  {showScriptEditor && <div className="ml-auto w-2 h-2 rounded-full bg-opus-purple-500" />}
                </button>
                <button
                  onClick={() => { onOpenTeleprompter(); setShowScriptMenu(false); }}
                  className={`w-full px-4 py-3 text-left transition-all flex items-center gap-3 ${showTeleprompter ? 'bg-opus-purple-600/20 text-white hover:bg-opus-purple-600/30' : 'text-white hover:bg-white/10'}`}
                >
                  <div className="relative flex items-center gap-3 flex-1">
                    <Play className="w-5 h-5 flex-shrink-0" />
                    <span className="text-sm font-medium">Present with Teleprompter</span>
                    <div className="ml-auto flex items-center gap-2">
                      {showTeleprompter && <div className="w-2 h-2 rounded-full bg-opus-purple-500" />}
                      <div className="w-6 h-6 rounded-full bg-green-600/20 flex items-center justify-center">
                        <Zap className="w-3 h-3 text-green-400" />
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
            className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition-all ${isScreenSharing ? 'bg-opus-purple-600 hover:bg-opus-purple-700' : 'bg-white/10 hover:bg-white/20'}`}
            title="Share content"
          >
            {isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <Monitor className="w-5 h-5" />}
          </button>
          {showShareMenu && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 bg-gray-900/95 backdrop-blur-xl border border-white/20 rounded-lg shadow-xl w-[220px] overflow-hidden z-50">
              <div className="py-1">
                <button
                  onClick={() => { isScreenSharing ? onStopScreenShare() : onStartScreenShare(); setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-white"
                >
                  {isScreenSharing
                    ? <><MonitorOff className="w-5 h-5 flex-shrink-0 text-opus-purple-400" /><span className="text-sm font-medium">Stop Screen Share</span></>
                    : <><Monitor className="w-5 h-5 flex-shrink-0" /><span className="text-sm font-medium">Screen Share</span></>
                  }
                </button>
                <button
                  onClick={() => { onShowToast('info', 'Presentation mode coming soon', 2000); setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-gray-400"
                >
                  <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
                  </svg>
                  <div className="flex-1">
                    <span className="text-sm font-medium">Presentation</span>
                    <span className="text-xs text-gray-500 block">Coming soon</span>
                  </div>
                </button>
                <button
                  onClick={() => { onShowToast('info', 'Additional sources coming soon', 2000); setShowShareMenu(false); }}
                  className="w-full px-4 py-3 text-left hover:bg-white/10 transition-all flex items-center gap-3 text-gray-400"
                >
                  <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                  <div className="flex-1">
                    <span className="text-sm font-medium">Other Sources</span>
                    <span className="text-xs text-gray-500 block">HDMI, Camera, etc.</span>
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
            onClick={() => {
              if (confirm('Leave the session?')) {
                leaveSession();
                router.push('/dashboard');
              }
            }}
            className="flex items-center gap-2 px-4 h-12 rounded-full bg-red-600 hover:bg-red-700 text-white transition-all"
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

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-3 h-12 rounded-full bg-red-600 hover:bg-red-700 text-white transition-all"
        title="End session options"
      >
        <PhoneOff className="w-5 h-5" />
        <ChevronDown className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-2 w-48 bg-[#1a1d2e]/95 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl overflow-hidden animate-slide-up z-50">
          <button
            onClick={() => {
              setOpen(false);
              if (confirm('Leave the session? Others can continue without you.')) {
                leaveSession();
                router.push('/dashboard');
              }
            }}
            className="w-full px-4 py-3 text-left text-white hover:bg-white/10 transition-all flex items-center gap-3 border-b border-white/10"
          >
            <ArrowLeft className="w-4 h-4" />
            <div>
              <div className="font-medium text-sm">Leave</div>
              <div className="text-xs text-gray-400">Session continues</div>
            </div>
          </button>
          <button
            onClick={() => {
              setOpen(false);
              if (confirm('End session for everyone? This cannot be undone.')) {
                socket?.emit('end-session', sessionId);
                leaveSession();
                router.push('/dashboard');
                showToast('success', 'Session ended for all participants');
              }
            }}
            className="w-full px-4 py-3 text-left text-red-400 hover:bg-red-500/10 transition-all flex items-center gap-3"
          >
            <PhoneOff className="w-4 h-4" />
            <div>
              <div className="font-medium text-sm">End for All</div>
              <div className="text-xs text-red-400/70">Ends for everyone</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
