import { useEffect, useRef } from 'react';

interface AudioProcessorOptions {
  volume: number; // 0-100
  gain: number; // 0-100 (50 is neutral)
  pan: number; // 0-100 (50 is center)
  noiseGate: number; // 0-100 (threshold)
  muted: boolean;
  enabled: boolean;
  // Compressor settings
  compressor?: {
    enabled: boolean;
    threshold: number; // -100 to 0 dB
    knee: number; // 0 to 40 dB
    ratio: number; // 1 to 20
    attack: number; // 0 to 1 seconds
    release: number; // 0 to 1 seconds
  };
  // EQ settings
  eq?: {
    enabled: boolean;
    low: number; // -40 to 40 dB
    mid: number; // -40 to 40 dB
    high: number; // -40 to 40 dB
  };
  // Limiter settings
  limiter?: {
    enabled: boolean;
    threshold: number; // -20 to 0 dB
  };
  // Reverb settings
  reverb?: {
    enabled: boolean;
    mix: number; // 0-100 (wet/dry mix)
  };
  // Echo/Delay settings
  echo?: {
    enabled: boolean;
    delay: number; // 0-1000 ms
    feedback: number; // 0-100
    mix: number; // 0-100 (wet/dry mix)
  };
}

/**
 * Hook to process audio from a MediaStream with advanced audio processing
 * Includes: volume, gain, pan, noise gate, compressor, EQ, limiter, reverb, and echo
 * Applies real-time audio effects using Web Audio API
 */
export function useAudioProcessor(
  stream: MediaStream | null,
  options: AudioProcessorOptions
) {
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const volumeNodeRef = useRef<GainNode | null>(null);
  const gateNodeRef = useRef<GainNode | null>(null);
  const panNodeRef = useRef<StereoPannerNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const destinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const noiseGateIntervalRef = useRef<number | null>(null);
  const resumeAttemptedRef = useRef(false);

  // Advanced processing nodes
  const compressorNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const eqLowNodeRef = useRef<BiquadFilterNode | null>(null);
  const eqMidNodeRef = useRef<BiquadFilterNode | null>(null);
  const eqHighNodeRef = useRef<BiquadFilterNode | null>(null);
  const limiterNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const reverbNodeRef = useRef<ConvolverNode | null>(null);
  const reverbGainNodeRef = useRef<GainNode | null>(null);
  const dryGainNodeRef = useRef<GainNode | null>(null);
  const reverbMixNodeRef = useRef<GainNode | null>(null);
  const delayNodeRef = useRef<DelayNode | null>(null);
  const delayFeedbackNodeRef = useRef<GainNode | null>(null);
  const delayMixNodeRef = useRef<GainNode | null>(null);

  useEffect(() => {
    if (!stream || !options.enabled) {
      // Cleanup
      if (noiseGateIntervalRef.current) {
        clearInterval(noiseGateIntervalRef.current);
        noiseGateIntervalRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
      sourceNodeRef.current = null;
      gainNodeRef.current = null;
      volumeNodeRef.current = null;
      gateNodeRef.current = null;
      panNodeRef.current = null;
      analyserRef.current = null;
      destinationRef.current = null;
      compressorNodeRef.current = null;
      eqLowNodeRef.current = null;
      eqMidNodeRef.current = null;
      eqHighNodeRef.current = null;
      limiterNodeRef.current = null;
      reverbNodeRef.current = null;
      reverbGainNodeRef.current = null;
      dryGainNodeRef.current = null;
      reverbMixNodeRef.current = null;
      delayNodeRef.current = null;
      delayFeedbackNodeRef.current = null;
      delayMixNodeRef.current = null;
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    // Log audio source details (helpful for HDMI/external sources)

    // Create audio context and nodes
    // Works with ANY audio source: microphone, HDMI, USB audio, virtual audio devices, etc.
    const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(stream);
    const gainNode = audioContext.createGain();
    const volumeNode = audioContext.createGain();
    const gateNode = audioContext.createGain();
    const panNode = audioContext.createStereoPanner();
    const analyser = audioContext.createAnalyser();
    const destination = audioContext.createMediaStreamDestination();

    // Create compressor
    const compressor = audioContext.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 30;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    // Create EQ (3-band: low, mid, high)
    const eqLow = audioContext.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.value = 200; // 200 Hz
    eqLow.gain.value = 0;

    const eqMid = audioContext.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 1000; // 1 kHz
    eqMid.Q.value = 1;
    eqMid.gain.value = 0;

    const eqHigh = audioContext.createBiquadFilter();
    eqHigh.type = 'highshelf';
    eqHigh.frequency.value = 3000; // 3 kHz
    eqHigh.gain.value = 0;

    // Create limiter (hard limiting to prevent clipping)
    const limiter = audioContext.createDynamicsCompressor();
    limiter.threshold.value = -1; // -1 dB
    limiter.knee.value = 0; // Hard knee
    limiter.ratio.value = 20; // High ratio for limiting
    limiter.attack.value = 0.001; // Fast attack
    limiter.release.value = 0.01; // Fast release

    // Create reverb nodes
    const reverbGain = audioContext.createGain();
    const dryGain = audioContext.createGain();
    const reverbMix = audioContext.createGain();
    reverbGain.gain.value = 0; // Wet signal (reverb)
    dryGain.gain.value = 1; // Dry signal (original)

    // Create simple reverb using ConvolverNode (we'll generate an impulse response)
    const reverb = audioContext.createConvolver();
    // Generate simple impulse response for reverb
    const reverbLength = audioContext.sampleRate * 2; // 2 seconds
    const reverbBuffer = audioContext.createBuffer(2, reverbLength, audioContext.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const channelData = reverbBuffer.getChannelData(channel);
      for (let i = 0; i < reverbLength; i++) {
        channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / reverbLength, 2);
      }
    }
    reverb.buffer = reverbBuffer;

    // Create delay (echo) nodes
    const delay = audioContext.createDelay(1.0); // Max 1 second delay
    delay.delayTime.value = 0.3; // 300ms default
    const delayFeedback = audioContext.createGain();
    delayFeedback.gain.value = 0.3; // 30% feedback
    const delayMix = audioContext.createGain();
    delayMix.gain.value = 0; // Start with no echo

    // Configure analyser
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;

    // Connect signal chain:
    // source -> gain -> gate -> compressor -> eq -> volume -> pan -> reverb/delay -> limiter -> analyser -> destination
    source.connect(gainNode);
    gainNode.connect(gateNode);
    gateNode.connect(compressor);
    compressor.connect(eqLow);
    eqLow.connect(eqMid);
    eqMid.connect(eqHigh);
    eqHigh.connect(volumeNode);
    volumeNode.connect(panNode);

    // Reverb routing (parallel wet/dry)
    panNode.connect(dryGain);
    panNode.connect(reverb);
    reverb.connect(reverbGain);
    dryGain.connect(reverbMix);
    reverbGain.connect(reverbMix);

    // Delay routing (with feedback loop)
    reverbMix.connect(delayMix); // Dry path
    reverbMix.connect(delay);    // Wet path
    delay.connect(delayFeedback);
    delayFeedback.connect(delay); // Feedback loop
    delay.connect(delayMix);

    // Final stage
    delayMix.connect(limiter);
    limiter.connect(analyser);
    analyser.connect(destination);

    // Store references
    audioContextRef.current = audioContext;
    sourceNodeRef.current = source;
    gainNodeRef.current = gainNode;
    volumeNodeRef.current = volumeNode;
    gateNodeRef.current = gateNode;
    panNodeRef.current = panNode;
    analyserRef.current = analyser;
    destinationRef.current = destination;
    compressorNodeRef.current = compressor;
    eqLowNodeRef.current = eqLow;
    eqMidNodeRef.current = eqMid;
    eqHighNodeRef.current = eqHigh;
    limiterNodeRef.current = limiter;
    reverbNodeRef.current = reverb;
    reverbGainNodeRef.current = reverbGain;
    dryGainNodeRef.current = dryGain;
    reverbMixNodeRef.current = reverbMix;
    delayNodeRef.current = delay;
    delayFeedbackNodeRef.current = delayFeedback;
    delayMixNodeRef.current = delayMix;

    // Function to resume audio context
    const resumeContext = async () => {
      if (audioContext.state === 'suspended' && !resumeAttemptedRef.current) {
        resumeAttemptedRef.current = true;
        try {
          await audioContext.resume();
        } catch {
          resumeAttemptedRef.current = false;
        }
      }
    };

    // Resume immediately if possible
    resumeContext();

    // Also try to resume on any user interaction
    const handleUserInteraction = () => {
      resumeContext();
      if (audioContext.state === 'running') {
        document.removeEventListener('click', handleUserInteraction);
        document.removeEventListener('keydown', handleUserInteraction);
      }
    };

    document.addEventListener('click', handleUserInteraction, { once: true });
    document.addEventListener('keydown', handleUserInteraction, { once: true });

    // The processed stream is available via destination.stream
    // Don't modify the original stream - just provide the processed one

    return () => {
      // Cleanup event listeners
      document.removeEventListener('click', handleUserInteraction);
      document.removeEventListener('keydown', handleUserInteraction);

      if (noiseGateIntervalRef.current) {
        clearInterval(noiseGateIntervalRef.current);
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
      resumeAttemptedRef.current = false;
    };
  }, [stream, options.enabled]);

  // Update volume
  useEffect(() => {
    if (volumeNodeRef.current) {
      // Convert 0-100 to 0-1, with exponential curve for better perception
      const volumeValue = options.muted ? 0 : Math.pow(options.volume / 100, 2);
      volumeNodeRef.current.gain.setValueAtTime(volumeValue, audioContextRef.current?.currentTime || 0);
    }
  }, [options.volume, options.muted]);

  // Update gain (amplification)
  useEffect(() => {
    if (gainNodeRef.current) {
      // Gain: 0-100, where 50 is neutral (1.0), 0 is 0.0, 100 is 2.0
      const gainValue = (options.gain / 50);
      gainNodeRef.current.gain.setValueAtTime(gainValue, audioContextRef.current?.currentTime || 0);
    }
  }, [options.gain]);

  // Update pan
  useEffect(() => {
    if (panNodeRef.current) {
      // Pan: 0-100 to -1 to 1 (0 = left, 50 = center, 100 = right)
      const panValue = (options.pan - 50) / 50;
      panNodeRef.current.pan.setValueAtTime(panValue, audioContextRef.current?.currentTime || 0);
    }
  }, [options.pan]);

  // Implement noise gate - separate from volume control
  useEffect(() => {
    if (!analyserRef.current || !gateNodeRef.current) return;

    // Clear existing interval
    if (noiseGateIntervalRef.current) {
      clearInterval(noiseGateIntervalRef.current);
    }

    // If noise gate is 0 or disabled, always keep gate open
    if (options.noiseGate === 0) {
      gateNodeRef.current.gain.setValueAtTime(1, audioContextRef.current?.currentTime || 0);
      return;
    }

    const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount);

    // Check audio level every 50ms
    const intervalId = window.setInterval(() => {
      if (!analyserRef.current || !gateNodeRef.current) return;

      analyserRef.current.getByteFrequencyData(dataArray);

      // Calculate average level
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) {
        sum += dataArray[i];
      }
      const average = sum / dataArray.length;
      const normalizedLevel = (average / 255) * 100;

      // Apply gate: if audio is below threshold, close gate (mute)
      if (normalizedLevel < options.noiseGate) {
        // Below threshold - gate closed
        gateNodeRef.current.gain.setValueAtTime(0, audioContextRef.current?.currentTime || 0);
      } else {
        // Above threshold - gate open (let audio through at full)
        gateNodeRef.current.gain.setValueAtTime(1, audioContextRef.current?.currentTime || 0);
      }
    }, 50);

    noiseGateIntervalRef.current = intervalId;

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [options.noiseGate]);

  // Update compressor settings
  useEffect(() => {
    if (!compressorNodeRef.current || !options.compressor) return;

    const { threshold, knee, ratio, attack, release } = options.compressor;
    const currentTime = audioContextRef.current?.currentTime || 0;

    compressorNodeRef.current.threshold.setValueAtTime(threshold, currentTime);
    compressorNodeRef.current.knee.setValueAtTime(knee, currentTime);
    compressorNodeRef.current.ratio.setValueAtTime(ratio, currentTime);
    compressorNodeRef.current.attack.setValueAtTime(attack, currentTime);
    compressorNodeRef.current.release.setValueAtTime(release, currentTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps list every primitive field read; depending on the options.compressor object would re-fire on its (inline-recreated) identity each render
  }, [
    options.compressor?.enabled,
    options.compressor?.threshold,
    options.compressor?.knee,
    options.compressor?.ratio,
    options.compressor?.attack,
    options.compressor?.release,
  ]);

  // Update EQ settings
  useEffect(() => {
    if (!eqLowNodeRef.current || !eqMidNodeRef.current || !eqHighNodeRef.current || !options.eq) return;

    const { low, mid, high } = options.eq;
    const currentTime = audioContextRef.current?.currentTime || 0;

    eqLowNodeRef.current.gain.setValueAtTime(low, currentTime);
    eqMidNodeRef.current.gain.setValueAtTime(mid, currentTime);
    eqHighNodeRef.current.gain.setValueAtTime(high, currentTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps list every primitive field read; depending on the options.eq object would re-fire on its (inline-recreated) identity each render
  }, [options.eq?.enabled, options.eq?.low, options.eq?.mid, options.eq?.high]);

  // Update limiter settings
  useEffect(() => {
    if (!limiterNodeRef.current || !options.limiter) return;

    const { threshold } = options.limiter;
    const currentTime = audioContextRef.current?.currentTime || 0;

    limiterNodeRef.current.threshold.setValueAtTime(threshold, currentTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps list every primitive field read; depending on the options.limiter object would re-fire on its (inline-recreated) identity each render
  }, [options.limiter?.enabled, options.limiter?.threshold]);

  // Update reverb settings
  useEffect(() => {
    if (!reverbGainNodeRef.current || !dryGainNodeRef.current || !options.reverb) return;

    const { mix, enabled } = options.reverb;
    const currentTime = audioContextRef.current?.currentTime || 0;

    if (!enabled) {
      // No reverb - 100% dry
      reverbGainNodeRef.current.gain.setValueAtTime(0, currentTime);
      dryGainNodeRef.current.gain.setValueAtTime(1, currentTime);
    } else {
      // Mix wet/dry based on mix value (0-100)
      const wetGain = mix / 100;
      const dryGain = 1 - (mix / 200); // Keep some dry signal even at 100% mix
      reverbGainNodeRef.current.gain.setValueAtTime(wetGain, currentTime);
      dryGainNodeRef.current.gain.setValueAtTime(dryGain, currentTime);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps list every primitive field read; depending on the options.reverb object would re-fire on its (inline-recreated) identity each render
  }, [options.reverb?.enabled, options.reverb?.mix]);

  // Update echo/delay settings
  useEffect(() => {
    if (!delayNodeRef.current || !delayFeedbackNodeRef.current || !delayMixNodeRef.current || !options.echo) return;

    const { delay: delayTime, feedback, mix, enabled } = options.echo;
    const currentTime = audioContextRef.current?.currentTime || 0;

    if (!enabled) {
      // No echo - set mix to 0
      delayMixNodeRef.current.gain.setValueAtTime(1, currentTime); // Full dry signal
      delayFeedbackNodeRef.current.gain.setValueAtTime(0, currentTime);
    } else {
      // Update delay parameters
      delayNodeRef.current.delayTime.setValueAtTime(delayTime / 1000, currentTime); // Convert ms to seconds
      delayFeedbackNodeRef.current.gain.setValueAtTime(feedback / 100, currentTime);

      // Mix calculation (higher mix = more echo)
      const echoGain = 1 + (mix / 100); // 1.0 to 2.0
      delayMixNodeRef.current.gain.setValueAtTime(echoGain, currentTime);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps list every primitive field read; depending on the options.echo object would re-fire on its (inline-recreated) identity each render
  }, [options.echo?.enabled, options.echo?.delay, options.echo?.feedback, options.echo?.mix]);

  return {
    processedStream: destinationRef.current?.stream || null,
    audioContext: audioContextRef.current,
  };
}
