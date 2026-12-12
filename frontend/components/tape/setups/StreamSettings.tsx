'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '@/lib/api';
import type { BackupMode, DestinationDraft, PresetId, SetupDraft } from './api';

/**
 * Stream settings per destination (tracker stream-platform-presets).
 * Pattern from Restream and StreamYard: Cue picks each platform's own
 * recommended encoder settings, so the person picks a preset, never a
 * bitrate; OBS's habit of showing the resulting numbers in one quiet line
 * stays, so nothing is hidden. When the plan, Cue's encoder or the platform
 * cannot do what was picked, one calm line on that destination says so
 * (never a modal, never a blocker: the setup still saves).
 */

export const PRESET_OPTIONS: ReadonlyArray<{ id: PresetId; label: string }> = [
  { id: 'auto', label: 'Recommended' },
  { id: '1080p', label: '1080p 16:9' },
  { id: '720p', label: '720p 16:9' },
  { id: '1080p60', label: '1080p 60 fps' },
  { id: 'vertical', label: 'Vertical 9:16' },
  { id: 'square', label: 'Square 1:1' },
];

export interface PresetWarning { kind: 'plan' | 'encoder' | 'platform' | 'shared'; message: string }
export interface DestinationPreview { line: string; warnings: PresetWarning[] }
type PreviewBody = { success?: boolean; destinations?: DestinationPreview[] };

/** The settings each destination gets, read from the server (one source of truth with the encoder), 300 ms after the last change. */
export function usePresetPreview(draft: SetupDraft): DestinationPreview[] | null {
  const [out, setOut] = useState<DestinationPreview[] | null>(null);
  const key = JSON.stringify([draft.quality, draft.destinations.map((d) => [d.platform, d.preset, d.format, d.mode === 'key' ? d.rtmpUrl : ''])]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      const [quality, rows] = JSON.parse(key) as [string, Array<[string, string, string, string]>];
      void api.post('/api/setups/presets/preview', { quality, destinations: rows.map(([platform, preset, format, rtmpUrl]) => ({ platform, preset, format, rtmpUrl })) })
        .then((r) => { if (live) setOut((r as PreviewBody).destinations ?? null); });
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [key]);
  return out;
}

/** The canvas a preset implies; Recommended keeps the destination's own. */
export function withPreset(d: DestinationDraft, preset: PresetId): DestinationDraft {
  if (preset === 'vertical') return { ...d, preset, format: 'portrait' };
  if (preset === 'square') return { ...d, preset, format: 'square' };
  if (preset === 'auto') return { ...d, preset };
  return { ...d, preset, format: 'landscape' };
}

const FIELD = 'rounded-[12px] border border-[#C9CDD2] bg-white px-3 py-2 text-[15px] outline-none focus:border-black';

/** Delay choices (backend utils/streamDelay.ts DELAY_CHOICES; any whole second 0-120 is accepted). */
export const DELAY_OPTIONS: ReadonlyArray<number> = [0, 5, 10, 15, 30, 45, 60, 90, 120];
const delayName = (s: number): string => (s === 0 ? 'Off' : s >= 60 && s % 60 === 0 ? `${s / 60} min` : `${s} s`);
const BACKUP_OPTIONS: ReadonlyArray<{ id: BackupMode; label: string }> = [
  { id: 'failover', label: 'Switch to it if the main server drops' },
  { id: 'both', label: 'Send to both all the time' },
  { id: 'off', label: 'Off' },
];

/**
 * Stream delay and the backup server (tracker stream-abr-delay-failover).
 * Twitch's Stream Delay is one dropdown of seconds on the channel, named by
 * what it is for; OBS keeps its delay a single number beside the output.
 * Pattern kept: one quiet select per destination with plain choices, and a
 * one-line reason only when a delay is set. YouTube is the only platform
 * Cue streams to that offers a backup server (OBS users paste
 * "b.rtmp.youtube.com ... ?backup=1"), so the backup choice shows only there.
 */
function DeliveryRow({ d, onChange }: { d: DestinationDraft; onChange: (d: DestinationDraft) => void }) {
  const id = d.id ?? d.platform;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#6B6F76]">
        <label htmlFor={`delay-${id}`}>Stream delay</label>
        <select id={`delay-${id}`} aria-label="Stream delay" value={d.delaySec} onChange={(e) => onChange({ ...d, delaySec: Number(e.target.value) })} className={FIELD}>
          {DELAY_OPTIONS.map((s) => <option key={s} value={s}>{delayName(s)}</option>)}
        </select>
        {d.platform === 'youtube' && (
          <>
            <label htmlFor={`backup-${id}`}>Backup server</label>
            <select id={`backup-${id}`} aria-label="Backup server" value={d.backupMode} onChange={(e) => onChange({ ...d, backupMode: e.target.value as BackupMode })} className={FIELD}>
              {BACKUP_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </>
        )}
      </div>
      {d.delaySec > 0 && (
        <p data-testid="delay-line" className="text-[13px] text-[#4A4E55]">Viewers on this destination see the show {delayName(d.delaySec)} later. Their comments reach you that much later too.</p>
      )}
      {d.delaySec > 0 && d.platform === 'youtube' && d.backupMode === 'both' && (
        <p data-testid="delay-backup-line" className="text-[13px] text-[#4A4E55]">With a delay, the backup server takes over only if the main one drops.</p>
      )}
    </div>
  );
}

export function StreamSettingsRow({ d, preview, onChange }: { d: DestinationDraft; preview: DestinationPreview | undefined; onChange: (d: DestinationDraft) => void }) {
  return (
    <div className="mt-3 space-y-2" data-testid="stream-settings">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#6B6F76]">
        <label htmlFor={`preset-${d.id ?? d.platform}`}>Stream settings</label>
        <select id={`preset-${d.id ?? d.platform}`} aria-label="Stream settings" value={d.preset} onChange={(e) => onChange(withPreset(d, e.target.value as PresetId))} className={FIELD}>
          {PRESET_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <span data-testid="preset-line" className="text-[13px] text-[#4A4E55]">{preview?.line ?? ''}</span>
      </div>
      <DeliveryRow d={d} onChange={onChange} />
      {preview?.warnings.map((w) => (
        <p key={w.message} role="status" data-testid="platform-limit-warning" data-kind={w.kind} className="flex items-start gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">
          <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />{w.message}
        </p>
      ))}
    </div>
  );
}
