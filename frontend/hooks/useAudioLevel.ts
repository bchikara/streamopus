import { useEffect, useState, useRef } from 'react';

/**
 * Hook to monitor audio levels from a MediaStream
 * Returns a value between 0-100 representing the audio level
 */
export function useAudioLevel(stream: MediaStream | null, enabled: boolean = true): number {
  const [level, setLevel] = useState(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const resumeAttemptedRef = useRef(false);

  useEffect(() => {
    if (!stream || !enabled) {
      setLevel(0);
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      setLevel(0);
      return;
    }

    // Log audio source details (helpful for HDMI/external sources)
    console.log('[Audio Level Monitor] Monitoring tracks:', audioTracks.map((track, i) => ({
      index: i,
      label: track.label || 'Unknown',
      kind: track.kind,
      readyState: track.readyState,
      enabled: track.enabled
    })));

    // Create audio context and analyser
    // Works with ANY audio source: microphone, HDMI, USB audio, screen share audio, etc.
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    const audioContext = new AudioContextClass();
    const analyser = audioContext.createAnalyser();
    const source = audioContext.createMediaStreamSource(stream);

    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.3; // More responsive
    source.connect(analyser);

    audioContextRef.current = audioContext;
    analyserRef.current = analyser;

    // Function to resume audio context
    const resumeContext = async () => {
      if (audioContext.state === 'suspended' && !resumeAttemptedRef.current) {
        resumeAttemptedRef.current = true;
        try {
          await audioContext.resume();
          console.log('Audio context resumed successfully');
        } catch (err) {
          console.warn('Failed to resume audio context:', err);
          // Retry on next user interaction
          resumeAttemptedRef.current = false;
        }
      }
    };

    // Resume immediately if possible
    resumeContext();

    // Also try to resume on any user interaction
    const handleUserInteraction = () => {
      resumeContext();
      // Remove listeners after first successful resume
      if (audioContext.state === 'running') {
        document.removeEventListener('click', handleUserInteraction);
        document.removeEventListener('keydown', handleUserInteraction);
      }
    };

    document.addEventListener('click', handleUserInteraction, { once: true });
    document.addEventListener('keydown', handleUserInteraction, { once: true });

    const dataArray = new Uint8Array(analyser.frequencyBinCount);

    const updateLevel = () => {
      if (!analyserRef.current || !audioContextRef.current) return;

      // Use time domain data for more accurate real-time levels
      analyserRef.current.getByteTimeDomainData(dataArray);

      // Calculate RMS (Root Mean Square) for accurate volume
      let sumSquares = 0;
      for (let i = 0; i < dataArray.length; i++) {
        const normalized = (dataArray[i] - 128) / 128; // Convert to -1 to 1
        sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / dataArray.length);

      // Convert to decibel scale (0-100 range)
      // dB = 20 * log10(rms)
      const db = rms > 0 ? 20 * Math.log10(rms) : -Infinity;

      // Map dB to 0-100 scale (-60 dB to 0 dB)
      const minDb = -60;
      const maxDb = 0;
      let normalizedLevel = ((db - minDb) / (maxDb - minDb)) * 100;

      // Clamp to 0-100
      normalizedLevel = Math.max(0, Math.min(100, normalizedLevel));

      setLevel(normalizedLevel);

      animationFrameRef.current = requestAnimationFrame(updateLevel);
    };

    // Start monitoring immediately
    updateLevel();

    return () => {
      // Cleanup event listeners
      document.removeEventListener('click', handleUserInteraction);
      document.removeEventListener('keydown', handleUserInteraction);

      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
      resumeAttemptedRef.current = false;
    };
  }, [stream, enabled]);

  return level;
}
