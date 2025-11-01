'use client';

interface ControlBarProps {
  isMicOn: boolean;
  isCameraOn: boolean;
  isRecording?: boolean;
  isHost?: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onStartRecording?: () => void;
  onStopRecording?: () => void;
  onLeave?: () => void;
  className?: string;
}

export default function ControlBar({
  isMicOn,
  isCameraOn,
  isRecording = false,
  isHost = false,
  onToggleMic,
  onToggleCamera,
  onStartRecording,
  onStopRecording,
  onLeave,
  className = '',
}: ControlBarProps) {
  return (
    <div className={`flex items-center justify-center space-x-4 ${className}`}>
      {/* Mic Button */}
      <button
        onClick={onToggleMic}
        className={`p-4 rounded-full transition-colors ${
          isMicOn ? 'bg-gray-700 hover:bg-gray-600' : 'bg-red-600 hover:bg-red-700'
        }`}
        title={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
      >
        {isMicOn ? (
          <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path
              fillRule="evenodd"
              d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4zm4 10.93A7.001 7.001 0 0017 8a1 1 0 10-2 0A5 5 0 015 8a1 1 0 00-2 0 7.001 7.001 0 006 6.93V17H6a1 1 0 100 2h8a1 1 0 100-2h-3v-2.07z"
              clipRule="evenodd"
            />
          </svg>
        ) : (
          <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path d="M7 4a3 3 0 016 0v4a3 3 0 11-6 0V4z" />
            <path d="M5.5 9.643a.75.75 0 00-1.5 0V10c0 3.06 2.29 5.585 5.25 5.954V17.5h-1.5a.75.75 0 000 1.5h4.5a.75.75 0 000-1.5h-1.5v-1.546A6.001 6.001 0 0016 10v-.357a.75.75 0 00-1.5 0V10a4.5 4.5 0 01-9 0v-.357z" />
            <line x1="4" y1="4" x2="16" y2="16" stroke="currentColor" strokeWidth="2" />
          </svg>
        )}
      </button>

      {/* Camera Button */}
      <button
        onClick={onToggleCamera}
        className={`p-4 rounded-full transition-colors ${
          isCameraOn ? 'bg-gray-700 hover:bg-gray-600' : 'bg-red-600 hover:bg-red-700'
        }`}
        title={isCameraOn ? 'Turn off camera' : 'Turn on camera'}
      >
        {isCameraOn ? (
          <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6zM14.553 7.106A1 1 0 0014 8v4a1 1 0 00.553.894l2 1A1 1 0 0018 13V7a1 1 0 00-1.447-.894l-2 1z" />
          </svg>
        ) : (
          <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 20 20">
            <path d="M2 6a2 2 0 012-2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
            <line x1="4" y1="4" x2="16" y2="16" stroke="currentColor" strokeWidth="2" />
          </svg>
        )}
      </button>

      {/* Recording Button (Host only) */}
      {isHost && onStartRecording && onStopRecording && (
        <button
          onClick={isRecording ? onStopRecording : onStartRecording}
          className={`px-8 py-4 rounded-full font-semibold transition-colors ${
            isRecording
              ? 'bg-red-600 hover:bg-red-700 text-white'
              : 'bg-blue-600 hover:bg-blue-700 text-white'
          }`}
          title={isRecording ? 'Stop recording' : 'Start recording'}
        >
          {isRecording ? '⏹ Stop Recording' : '🎬 Start Recording'}
        </button>
      )}

      {/* Leave Button */}
      {onLeave && (
        <button
          onClick={onLeave}
          className="px-6 py-4 rounded-full bg-gray-700 hover:bg-gray-600 text-white font-semibold transition-colors"
          title="Leave studio"
        >
          Leave
        </button>
      )}
    </div>
  );
}
