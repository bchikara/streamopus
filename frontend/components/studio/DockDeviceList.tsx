'use client';

import { useEffect, useState } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { useMediaSettings } from '@/contexts/MediaSettingsContext';
import { logger } from '@/lib/logger';

/**
 * The camera or mic list inside a dock button's caret menu (Meet / Zoom put
 * device choice right on the mic and camera buttons). Locked while recording,
 * so a take never changes source halfway.
 */

const HEAD = 'px-4 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-wide text-[#6B6F76]';
const ITEM = 'flex w-full items-center gap-3 px-4 py-2 text-left text-[14px] hover:bg-[#F6F7F8] disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

export function Radio({ on }: { on: boolean }) {
  return <span className={`h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-black ${on ? 'bg-[#C7F000]' : ''}`} />;
}

export function DockDeviceList({ kind, locked, onPicked }: { kind: 'camera' | 'microphone'; locked: boolean; onPicked: () => void }) {
  const { switchDevice } = useResilientStudio();
  const { settings } = useMediaSettings();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const want = kind === 'camera' ? 'videoinput' : 'audioinput';
    navigator.mediaDevices.enumerateDevices().then((all) => setDevices(all.filter((d) => d.kind === want && d.deviceId))).catch(() => setDevices([]));
  }, [kind]);
  const current = (kind === 'camera' ? settings.selectedCamera : settings.selectedMicrophone) ?? devices[0]?.deviceId;
  if (devices.length === 0) return null;
  return (
    <>
      <p className={HEAD}>{kind === 'camera' ? 'Camera' : 'Microphone'}</p>
      {locked && <p className="px-4 pb-1 text-[12px] text-[#4A4E55]">Locked while recording.</p>}
      {devices.map((d, i) => (
        <button key={d.deviceId} type="button" role="menuitemradio" aria-checked={current === d.deviceId} disabled={locked}
          onClick={() => { switchDevice(kind, d.deviceId).catch((e) => logger.error('Device switch failed', e)); onPicked(); }}
          className={`${ITEM} ${current === d.deviceId ? 'font-semibold' : ''}`}>
          <Radio on={current === d.deviceId} />
          <span className="truncate">{d.label || `${kind === 'camera' ? 'Camera' : 'Microphone'} ${i + 1}`}</span>
        </button>
      ))}
    </>
  );
}
