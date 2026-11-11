import type { GuestStatus } from '@/lib/studio/stageStore';

/**
 * Turn a guest's device report and connection into the few facts a host acts
 * on. Each check says what was found in words ("MacBook Pro Microphone",
 * "Mic blocked"), never just a tick, because the classic failure is the right
 * permission on the wrong device.
 */

export type Tone = 'ok' | 'warn' | 'bad' | 'off';
export interface Check { key: string; label: string; detail: string; tone: Tone }

const STALE_MS = 5000;

function shortLabel(label: string): string {
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').replace(/^Default - /, '').trim();
}

export function deviceChecks(status: GuestStatus | undefined, quality: string | undefined, now: number): Check[] {
  if (!status || now - status.at > STALE_MS) {
    return [{ key: 'report', label: 'Checking devices', detail: 'Waiting for their device report', tone: 'off' }];
  }
  const mic: Check = status.micPermission === 'denied'
    ? { key: 'mic', label: 'Mic blocked', detail: 'Their browser is blocking the mic. They need to allow it in the address bar.', tone: 'bad' }
    : !status.micOn
      ? { key: 'mic', label: 'Mic off', detail: shortLabel(status.micLabel) || 'Muted by them', tone: 'off' }
      : { key: 'mic', label: shortLabel(status.micLabel) || 'Mic', detail: 'Microphone', tone: 'ok' };
  const cam: Check = status.camPermission === 'denied'
    ? { key: 'cam', label: 'Camera blocked', detail: 'Their browser is blocking the camera.', tone: 'bad' }
    : !status.camOn
      ? { key: 'cam', label: 'Camera off', detail: 'Turned off by them', tone: 'off' }
      : { key: 'cam', label: shortLabel(status.camLabel) || 'Camera', detail: 'Camera', tone: 'ok' };
  const ears: Check = status.headphones
    ? { key: 'ears', label: 'Headphones', detail: shortLabel(status.outputLabel) || 'Headphones detected', tone: 'ok' }
    : { key: 'ears', label: 'No headphones', detail: 'Speakers can cause echo. Ask them to plug in headphones.', tone: 'warn' };
  const net: Check = quality === 'poor'
    ? { key: 'net', label: 'Weak network', detail: 'Their connection is struggling', tone: 'warn' }
    : quality === 'lost'
      ? { key: 'net', label: 'Connection lost', detail: 'They are reconnecting', tone: 'bad' }
      : { key: 'net', label: 'Network good', detail: 'Connection is stable', tone: 'ok' };
  const checks = [mic, cam, ears, net];
  const up = status.upload;
  if (up && up.failed > 0) checks.push({ key: 'upload', label: 'Upload failed', detail: 'Part of their recording did not upload. Ask them to keep the tab open.', tone: 'bad' });
  else if (up && up.pending > 0) checks.push({ key: 'upload', label: `Saving${up.percent !== null ? ` ${up.percent}%` : ''}`, detail: 'Their recording is still uploading. Ask them to keep the tab open.', tone: 'warn' });
  else if (up && up.completed > 0) checks.push({ key: 'upload', label: 'Recording saved', detail: 'Their recording is uploaded. They are safe to leave.', tone: 'ok' });
  return checks;
}
