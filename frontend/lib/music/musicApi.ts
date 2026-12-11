import { api } from '@/lib/api';

/** Keep music out (backend utils/musicFilter.ts, controllers/musicFilterController.ts) over REST. */

export interface SoundMute { startSec: number; endSec: number }
export interface TakeMusic {
  musicTrack: boolean;
  programMusic: boolean;
  mixed: boolean;
  /** One calm line, or null when nothing in the take may be music. */
  warning: string | null;
  remind: boolean;
  mutes: SoundMute[];
  canMute: boolean;
}

type Body = { success?: boolean; message?: string; music?: TakeMusic; mutes?: SoundMute[] };

export async function fetchTakeMusic(recordingId: string): Promise<TakeMusic | null> {
  const r = (await api.get(`/api/recordings/${encodeURIComponent(recordingId)}/music`)) as Body;
  return r.success && r.music ? r.music : null;
}

export async function muteComputerSound(recordingId: string, mutes: SoundMute[]): Promise<{ mutes?: SoundMute[]; error?: string }> {
  const r = (await api.post(`/api/recordings/${encodeURIComponent(recordingId)}/music/mute`, { mutes })) as Body;
  return r.success ? { mutes: r.mutes } : { error: r.message ?? 'Could not mute the computer sound. Try again.' };
}
