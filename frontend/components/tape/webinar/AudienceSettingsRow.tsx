'use client';

import { INPUT } from '../ui';

/**
 * The view-only audience settings in Registration (Zoom Webinars' attendee
 * capacity, StreamYard On-Air): play the show on the watch page itself, how
 * many may watch at once, and whether attendees chat. People beyond the
 * stage never join the video room, so the number can be large.
 */

export interface AudienceDraft { audienceOn: boolean; audienceCap: string; audienceChat: boolean }

export const audienceDraftOf = (a: { enabled: boolean; capacity: number; chat: boolean } | undefined): AudienceDraft => ({
  audienceOn: a?.enabled ?? true, audienceCap: String(a?.capacity ?? 1000), audienceChat: a?.chat ?? true,
});

export const audiencePatchOf = (d: AudienceDraft) => ({
  audience: { enabled: d.audienceOn, chat: d.audienceChat, capacity: Number(d.audienceCap) >= 1 ? Math.floor(Number(d.audienceCap)) : 1000 },
});

export function AudienceSettingsRow({ d, set }: { d: AudienceDraft; set: (p: Partial<AudienceDraft>) => void }) {
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">Watch on the event page</p>
      <p className="text-[14px] text-[#4A4E55]">Registrants watch the show right on their watch page and can chat, ask questions, answer polls and raise a hand. They never join the studio unless you invite them to the stage.</p>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={d.audienceOn} onChange={(e) => set({ audienceOn: e.target.checked })} className="h-4 w-4 accent-black" /> Play the show on the watch page</label>
      {d.audienceOn && (
        <div className="flex flex-wrap items-end gap-4">
          <label className="block text-[14px]"><span className="mb-1 block text-[#4A4E55]">Most watching at once</span>
            <input type="number" min={1} max={20000} aria-label="Most watching at once" value={d.audienceCap} onChange={(e) => set({ audienceCap: e.target.value })} className={`${INPUT} max-w-[180px]`} />
          </label>
          <label className="flex items-center gap-2 pb-3 text-[14px]"><input type="checkbox" checked={d.audienceChat} onChange={(e) => set({ audienceChat: e.target.checked })} className="h-4 w-4 accent-black" /> Attendee chat</label>
        </div>
      )}
    </div>
  );
}
