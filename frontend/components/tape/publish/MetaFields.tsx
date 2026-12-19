'use client';

import { INPUT, SEGMENT, SEGMENTED } from '../ui';
import type { ComposeDraft, ComposeSource, FacebookInput, InstagramInput, MetaLimits } from '@/lib/social/socialApi';

/**
 * Instagram and Facebook fields, as their own composers ask for them
 * (Instagram's "Share to feed" switch on a Reel, Meta Business Suite's
 * Reel / Video choice for a Page). The limits each platform enforces are
 * shown as counts and one calm line under the field, before Publish, so the
 * server's refusal is never the first time the person hears of them.
 */

const LABEL = 'block text-[14px] font-medium';
const HINT = 'mt-1 text-[13px] text-[#6B6F76]';
const WARN = 'mt-1 text-[13px] text-[#C42A14]';

/** Fallbacks matching backend metaRules.ts, for an older server that does not send them. */
export const META_DEFAULTS: MetaLimits = {
  igCaption: 2200, igHashtags: 30, igMentions: 20, igReelMinSec: 3, igReelMaxSec: 900, igMaxBytes: 300 * 1048576,
  fbReelMinSec: 3, fbReelMaxSec: 90, fbVideoMaxSec: 14_400, fbMaxBytes: 1024 * 1048576, fbTitle: 255, fbDescription: 63_206,
};

export const countHashtags = (text: string): number => (text.match(/(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu) ?? []).length;
export const countMentions = (text: string): number => (text.match(/(^|[^\p{L}\p{N}_.])@[A-Za-z0-9_.]+/gu) ?? []).length;

const mins = (sec: number): string => (sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec} s`);

function Count({ n, max, label }: { n: number; max: number; label?: string }) {
  return <span className={`text-[13px] tabular-nums ${n > max ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{n}/{max}{label ? ` ${label}` : ''}</span>;
}

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ v: T; text: string; disabled?: boolean }>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex flex-wrap ${SEGMENTED}`}>
      {options.map((o) => <button key={o.v} type="button" role="radio" aria-checked={value === o.v} disabled={o.disabled} onClick={() => onChange(o.v)} className={`${SEGMENT} disabled:opacity-40`}>{o.text}</button>)}
    </div>
  );
}

export const instagramStart = (d: ComposeDraft): InstagramInput => ({ caption: d.instagram?.caption ?? d.tiktok.caption, placement: 'reels_and_feed', coverAtSec: null });
export const facebookStart = (d: ComposeDraft): FacebookInput => ({ format: d.facebook?.format ?? 'video', title: (d.facebook?.title ?? d.youtube.title).slice(0, 255), description: d.facebook?.description ?? d.youtube.description });

/** Why this file cannot go to Instagram as it is (length, size), or ''. */
export function instagramFileProblem(source: ComposeSource, l: MetaLimits): string {
  const d = source.durationSec;
  if (d !== undefined && d < l.igReelMinSec) return `Instagram Reels must be at least ${mins(l.igReelMinSec)} long.`;
  if (d !== undefined && d > l.igReelMaxSec) return `Instagram Reels can be up to ${mins(l.igReelMaxSec)} long. Pick a shorter clip.`;
  if (source.sizeBytes > l.igMaxBytes) return `Instagram takes files up to ${Math.round(l.igMaxBytes / 1048576)} MB.`;
  return '';
}

export function InstagramFields({ value, onChange, source, limits }: { value: InstagramInput; onChange: (v: InstagramInput) => void; source: ComposeSource; limits: MetaLimits }) {
  const set = (patch: Partial<InstagramInput>) => onChange({ ...value, ...patch });
  const tags = countHashtags(value.caption);
  const mentions = countMentions(value.caption);
  const problem = instagramFileProblem(source, limits);
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Caption</span><Count n={value.caption.length} max={limits.igCaption} /></span>
        <textarea value={value.caption} rows={4} onChange={(e) => set({ caption: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="ig-caption" />
        <span className="mt-1 flex gap-3"><Count n={tags} max={limits.igHashtags} label="hashtags" /><Count n={mentions} max={limits.igMentions} label="mentions" /></span>
      </label>
      <div>
        <p className={LABEL}>Where it shows</p>
        <div className="mt-1.5"><Seg label="Where it shows" value={value.placement} onChange={(v) => set({ placement: v })} options={[{ v: 'reels_and_feed', text: 'Reels and feed' }, { v: 'reels_only', text: 'Reels only' }]} /></div>
        <p className={HINT}>{value.placement === 'reels_and_feed' ? 'Also in your profile grid and followers’ feeds.' : 'Only in the Reels tab.'}</p>
      </div>
      {source.aspect !== '9:16' && <p className={HINT}>Instagram plays Reels full screen at 9:16; this {source.aspect} video will show with bars.</p>}
      {problem && <p role="alert" className={WARN}>{problem}</p>}
    </div>
  );
}

/** Why this file cannot go to Facebook in the chosen format, or ''. */
export function facebookFileProblem(format: FacebookInput['format'], source: ComposeSource, l: MetaLimits): string {
  const d = source.durationSec;
  if (format === 'reel' && source.aspect !== '9:16') return 'A Facebook Reel must be vertical (9:16). Post it as a video instead.';
  if (format === 'reel' && d !== undefined && (d < l.fbReelMinSec || d > l.fbReelMaxSec)) return `A Facebook Reel must be ${mins(l.fbReelMinSec)} to ${mins(l.fbReelMaxSec)} long. Post it as a video instead.`;
  if (format === 'video' && d !== undefined && d > l.fbVideoMaxSec) return `A Facebook video can be up to ${mins(l.fbVideoMaxSec)} long.`;
  if (source.sizeBytes > l.fbMaxBytes) return `Facebook takes files up to ${Math.round(l.fbMaxBytes / 1048576)} MB from Cue.`;
  return '';
}

export function FacebookFields({ value, onChange, source, limits }: { value: FacebookInput; onChange: (v: FacebookInput) => void; source: ComposeSource; limits: MetaLimits }) {
  const set = (patch: Partial<FacebookInput>) => onChange({ ...value, ...patch });
  const reelFits = facebookFileProblem('reel', source, limits) === '';
  const problem = facebookFileProblem(value.format, source, limits);
  return (
    <div className="space-y-4">
      <div>
        <p className={LABEL}>Post as</p>
        <div className="mt-1.5" data-testid="fb-format"><Seg label="Post as" value={value.format} onChange={(v) => set({ format: v })} options={[{ v: 'video', text: 'Video' }, { v: 'reel', text: 'Reel', disabled: !reelFits && value.format !== 'reel' }]} /></div>
        <p className={HINT}>{reelFits ? 'Reels are vertical and up to 90 seconds.' : 'Reels need a vertical clip up to 90 seconds; this one goes as a video.'}</p>
      </div>
      {value.format === 'video' && (
        <label className="block">
          <span className="flex items-center justify-between"><span className={LABEL}>Title</span><Count n={value.title.length} max={limits.fbTitle} /></span>
          <input value={value.title} onChange={(e) => set({ title: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="fb-title" />
        </label>
      )}
      <label className="block">
        <span className={LABEL}>Description</span>
        <textarea value={value.description} rows={4} onChange={(e) => set({ description: e.target.value })} className={`mt-1.5 ${INPUT}`} />
      </label>
      {problem && <p role="alert" className={WARN}>{problem}</p>}
    </div>
  );
}
