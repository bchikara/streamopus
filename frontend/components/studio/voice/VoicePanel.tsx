'use client';

import type { Socket } from 'socket.io-client';
import { Sheet } from '@/components/cue/Sheet';
import { useStudioActions } from '@/contexts/studioStores';
import { CrewSoundSection } from './CrewSoundSection';
import { LiveTtsSection } from './LiveTtsSection';
import { MySoundSection } from './MySoundSection';
import { VoiceFxSection } from './VoiceFxSection';
import { useAudioError, useLiveAudioView } from './useLiveSound';

/**
 * The studio's "Voice" panel (trackers audio-live-dsp, live-tts-voice-fx): everyone's own mic
 * processing and voice effect; for the host and producers also everyone's sound, the guests'
 * voice-effect permission and "Say on stream". Docked in the one side-panel slot like the Mixer.
 */
export function VoicePanel({ isOpen, onClose, socket, sessionId, role, me, recording }: {
  isOpen: boolean; onClose: () => void; socket: Socket | null; sessionId: string; role: 'host' | 'producer' | 'guest'; me: { id: string; name: string }; recording: boolean;
}) {
  const view = useLiveAudioView(sessionId);
  const error = useAudioError(socket);
  const { getRoom } = useStudioActions();
  const crew = role !== 'guest';
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Voice">
      <div className="space-y-4 bg-[#F6F7F8] p-3 pb-6" data-testid="voice-panel">
        <MySoundSection recording={recording} />
        <VoiceFxSection allowed={crew || view.guestsFx} />
        {crew && <CrewSoundSection socket={socket} sessionId={sessionId} view={view} me={me} />}
        {crew && <LiveTtsSection socket={socket} sessionId={sessionId} getRoom={getRoom} me={me} />}
        {error && <p role="alert" className="px-1 text-[13px] font-medium text-[#C42A14]">{error}</p>}
      </div>
    </Sheet>
  );
}
