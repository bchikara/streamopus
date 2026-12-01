'use client';

import { api } from '@/lib/api';
import { HowToConnect } from '@/components/tape/help/HowToConnect';
import { streamGuideId } from '@/lib/help/connectGuideTypes';
import type { RegisteredDestination } from '@/lib/studio/liveTargets';
import { PLATFORMS, type Platform } from './liveStreamPlatforms';

/**
 * A destination typed into the Go live dialog for this show only. The key is
 * input the host types: it is sent once to the server, which keeps it and
 * answers with a handle (backend services/liveTargets.ts). The dialog then
 * holds only the handle, the ingest host and a masked hint; the form is
 * cleared, so the key is not kept in the page.
 */

export type NewDest = { platform: Platform; label: string; server: string; key: string };

export const emptyDraft = (platform: Platform = 'youtube', label = ''): NewDest => ({ platform, label, server: PLATFORMS[platform].rtmpUrl, key: '' });

export async function registerDestination(roomName: string, d: NewDest): Promise<{ ok: true; destination: RegisteredDestination } | { ok: false; message: string }> {
  const r = (await api.post('/api/livekit/destinations', {
    roomName, platform: d.platform, url: d.server || PLATFORMS[d.platform].rtmpUrl, streamKey: d.key,
  })) as { destination?: RegisteredDestination; message?: string; status?: number };
  if (r.destination?.handle) {
    const { handle, platform, host, keyHint } = r.destination;
    return { ok: true, destination: { handle, platform, host, keyHint } };
  }
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || 'Could not add that destination.' };
}

const FIELD = 'w-full rounded-[12px] border-[1.5px] border-black/25 bg-white px-3 py-2 text-[14px] text-black outline-none placeholder:text-[#4A4E55] focus:border-black';

export function AddDestination({ value, onChange, onAdd, onCancel, busy, error }: { value: NewDest; onChange: (v: NewDest) => void; onAdd: () => void; onCancel: () => void; busy: boolean; error: string | null }) {
  const preset = PLATFORMS[value.platform];
  const custom = value.platform === 'custom' || value.platform === 'tiktok';
  return (
    <div className="space-y-3 rounded-[16px] border-[1.5px] border-black p-3">
      <label className="block text-[13px] font-semibold">Platform
        <select value={value.platform} onChange={(e) => { const p = e.target.value as Platform; onChange({ ...value, platform: p, server: PLATFORMS[p].rtmpUrl }); }} className={`${FIELD} mt-1`}>
          {(Object.keys(PLATFORMS) as Platform[]).map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}
        </select>
      </label>
      {custom && <input type="text" placeholder="Server URL (rtmp://…)" value={value.server} onChange={(e) => onChange({ ...value, server: e.target.value })} className={FIELD} />}
      <input type="password" autoComplete="off" placeholder="Stream key" value={value.key} onChange={(e) => onChange({ ...value, key: e.target.value })} className={FIELD} />
      <p className="text-[12px] text-[#4A4E55]">{preset.keyHelp} Added here, it is used for this show only; add it to a setup to keep it. <HowToConnect guide={streamGuideId(value.platform)} className="!text-[12px]" /></p>
      {error && <p role="alert" className="text-[12px] text-[#C42A14]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-full px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8]">Cancel</button>
        <button type="button" onClick={onAdd} disabled={busy || (!value.key.trim() && value.platform !== 'custom')} className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-4 py-1.5 text-[13px] font-semibold disabled:opacity-40">{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </div>
  );
}
