'use client';

import { Captions } from 'lucide-react';
import { FOCUS } from '../ui';
import type { CaptionChoice, Quota } from '@/lib/social/socialApi';

/**
 * Caption tracks for a long video going to YouTube.
 *
 * Pattern: YouTube Studio's Subtitles page lists one row per language with
 * the video's own language marked as the original; adding a language is a
 * choice per row, not a separate step. So: a checklist inside the YouTube
 * block, the transcript's language ticked by default, translations offered
 * unticked. YouTube counts each caption track against Cue's daily upload
 * budget (400 units), so the line under it says what the picked tracks cost
 * and how many uploads like this still fit today, the same calm wording as
 * the composer's quota line, never a blocking warning. What was and was not
 * added is said on the post afterwards (the post's notes).
 */

export function CaptionPicker({ choices, value, onChange, quota }: { choices: CaptionChoice[]; value: string[]; onChange: (v: string[]) => void; quota?: Quota | null }) {
  if (!choices.length) return null;
  const toggle = (code: string, on: boolean) => onChange(on ? [...value, code].filter((c, i, a) => a.indexOf(c) === i) : value.filter((c) => c !== code));
  const units = (quota?.captionUnits ?? 400) * value.length;
  const each = (quota?.uploadUnits ?? 0) + units;
  const fit = quota && each > 0 ? Math.floor(quota.remaining / each) : null;
  return (
    <fieldset data-testid="yt-captions" className="rounded-[14px] border border-[#E3E5E8] bg-white p-3">
      <legend className="flex items-center gap-1.5 px-1 text-[14px] font-medium"><Captions size={15} aria-hidden /> Captions on YouTube</legend>
      <ul className="mt-1 space-y-1.5">
        {choices.map((c) => (
          <li key={c.language}>
            <label className="flex items-center gap-2 text-[14px]">
              <input type="checkbox" data-testid={`yt-caption-${c.language}`} checked={value.includes(c.language)} onChange={(e) => toggle(c.language, e.target.checked)} className={`h-4 w-4 accent-black ${FOCUS}`} />
              <span>{c.name}</span>
              <span className="text-[13px] text-[#6B6F76]">{c.original ? 'from the transcript' : 'translation'}</span>
            </label>
          </li>
        ))}
      </ul>
      <p data-testid="yt-captions-quota" className="mt-2 text-[13px] text-[#6B6F76]">
        {value.length === 0 ? 'No caption tracks: viewers get YouTube’s automatic captions, if any.'
          : `${value.length} caption track${value.length === 1 ? '' : 's'} use ${units.toLocaleString('en-US')} of YouTube’s daily units for this server${fit !== null ? `; about ${fit} upload${fit === 1 ? '' : 's'} like this fit today` : ''}. Past the limit, captions wait until you add them in YouTube Studio.`}
      </p>
    </fieldset>
  );
}
