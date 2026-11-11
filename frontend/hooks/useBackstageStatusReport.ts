import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { GuestStatus } from '@/lib/studio/stageStore';

/**
 * A guest's own device facts, sent once a second to the host and producers
 * (relayed only to them by the server). This is what lets the host see
 * "MacBook built-in mic" or "no headphones" before bringing someone on,
 * instead of finding out live. Research: docs/BACKSTAGE_RESEARCH.md need 1.
 */

const HEADPHONES = /head(phone|set)|airpods|buds|earphone|beats|bluetooth/i;

function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  return `${browser} on ${os}`;
}

async function permission(name: 'microphone' | 'camera'): Promise<GuestStatus['micPermission']> {
  try {
    const result = await navigator.permissions.query({ name: name as PermissionName });
    return result.state;
  } catch {
    return 'unknown';
  }
}

async function outputLabel(): Promise<string> {
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
    return (outs.find((d) => d.deviceId === 'default') ?? outs[0])?.label ?? '';
  } catch {
    return '';
  }
}

/** Peak mic level since the last read, 0..1. */
function usePeakLevel(stream: MediaStream | null): () => number {
  const peak = useRef(0);
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!track) return;
    let raf = 0;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
        peak.current = Math.max(peak.current, Math.min(1, Math.sqrt(sum / data.length) * 3.2));
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* no level, the rest of the report still goes */ }
    return () => { cancelAnimationFrame(raf); ctx?.close().catch(() => {}); };
  }, [stream]);
  return useCallback(() => { const p = peak.current; peak.current = 0; return p; }, []);
}

export function useBackstageStatusReport(options: {
  socket: Socket | null;
  sessionId: string;
  enabled: boolean;
  micStream: MediaStream | null;
  camStream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  upload: GuestStatus['upload'];
}): void {
  const { socket, sessionId, enabled, micStream, camStream, micOn, camOn, upload } = options;
  const readPeak = usePeakLevel(enabled ? micStream : null);
  const latest = useRef({ micStream, camStream, micOn, camOn, upload });
  latest.current = { micStream, camStream, micOn, camOn, upload };

  useEffect(() => {
    if (!socket || !enabled) return;
    const device = describeDevice(navigator.userAgent);
    const send = async () => {
      const now = latest.current;
      const micLabel = now.micStream?.getAudioTracks()[0]?.label ?? '';
      const output = await outputLabel();
      const status: Omit<GuestStatus, 'at'> = {
        micLabel,
        camLabel: now.camStream?.getVideoTracks()[0]?.label ?? '',
        outputLabel: output,
        micOn: now.micOn,
        camOn: now.camOn,
        micLevel: readPeak(),
        headphones: HEADPHONES.test(output) || HEADPHONES.test(micLabel),
        micPermission: await permission('microphone'),
        camPermission: await permission('camera'),
        device,
        upload: now.upload,
      };
      socket.emit('backstage:status', { sessionId, status });
    };
    void send();
    const id = window.setInterval(() => { void send(); }, 1000);
    return () => window.clearInterval(id);
  }, [socket, sessionId, enabled, readPeak]);
}
