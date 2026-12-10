'use client';

import { Switch } from '../settings/parts';
import { musicOutDefault, type SetupDraft } from './api';

/**
 * "Keep music out of recordings and clips" (rec-music-filter, backend utils/musicFilter.ts).
 * Pattern: Twitch Soundtrack and Restream's VOD music filter. One switch, set once per setup,
 * never asked per show: music still plays live, the saved show, replays and clips leave it out.
 * Until the creator touches it, it follows the destinations (on for Twitch and YouTube, whose
 * VODs and clips get muted or claimed over music) and says so.
 */
export function MusicOutRow({ draft, onChange }: { draft: SetupDraft; onChange: (musicOut: boolean | null) => void }) {
  const auto = musicOutDefault(draft.destinations);
  const chosen = typeof draft.musicOut === 'boolean';
  const on = chosen ? Boolean(draft.musicOut) : auto;
  const label = 'Keep music out of recordings and clips';
  return (
    <section aria-label="Music" className="rounded-[20px] border border-[#E3E5E8] bg-white p-4" data-testid="music-out-row">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-medium">{label}</h2>
          <p className="mt-1 text-[15px] text-[#4A4E55]">
            Music from the soundboard and clips you play still goes out live. The saved show, replays and clips leave it out, and it is kept as its own track.
          </p>
          <p className="mt-1 text-[13px] text-[#4A4E55]">
            {chosen
              ? <>Set by you. <button type="button" onClick={() => onChange(null)} className="underline underline-offset-2 hover:text-black">Use the default</button></>
              : auto ? 'On by default: this setup streams to Twitch or YouTube.' : 'Off by default for these destinations.'}
          </p>
        </div>
        <Switch label={label} on={on} onChange={(v) => onChange(v)} />
      </div>
    </section>
  );
}
