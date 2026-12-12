'use client';

import { useEffect, useState } from 'react';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';
import { Switch } from '../settings/parts';
import { CaptionPicker } from './CaptionPicker';
import { getCreatorInfo, type Account, type CaptionChoice, type Category, type Quota, type ComposeSource, type CreatorInfo, type TiktokInput, type YoutubeInput } from '@/lib/social/socialApi';

/**
 * Each platform's own fields, as its own upload screen asks for them:
 * YouTube Studio's details (title, description, tags, category, visibility,
 * the required "made for kids" answer, thumbnail) and TikTok's direct-post
 * rules (creator name shown, privacy picked from the creator's own options
 * with no default, comment/duet/stitch switches, the music usage line).
 * Choices a review has not unlocked yet are shown, explained, not offered.
 */

const LABEL = 'block text-[14px] font-medium';
const HINT = 'mt-1 text-[13px] text-[#6B6F76]';

export function Count({ n, max }: { n: number; max: number }) {
  return <span className={`text-[13px] tabular-nums ${n > max ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{n}/{max}</span>;
}

export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: Array<{ v: T; text: string; disabled?: boolean }>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex flex-wrap ${SEGMENTED}`}>
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} disabled={o.disabled} onClick={() => onChange(o.v)} className={`${SEGMENT} disabled:opacity-40`}>{o.text}</button>
      ))}
    </div>
  );
}

/** `captionChoices`: the transcript's own language starts ticked (YouTube Studio adds the original first); translations are opt-in. */
export function youtubeStart(title: string, description: string, tags: string[], hasThumb: boolean, chapters: number, captionChoices: CaptionChoice[] = []): YoutubeInput {
  const original = captionChoices.filter((c) => c.original).map((c) => c.language);
  return { title: title.slice(0, 100), description, tags, categoryId: '22', privacy: 'private', madeForKids: null, thumbnail: hasThumb, chapters: chapters >= 3, ...(original.length ? { captions: original } : {}) };
}

export function YoutubeFields({ value, onChange, audited, categories, source, chapterText, quota }: {
  value: YoutubeInput; onChange: (v: YoutubeInput) => void; audited: boolean; categories: Category[]; source: ComposeSource; chapterText: string; quota?: Quota | null;
}) {
  const set = (patch: Partial<YoutubeInput>) => onChange({ ...value, ...patch });
  const [tagText, setTagText] = useState(value.tags.join(', '));
  // Tags changed from outside the box ("Fix it", Undo): show them.
  const joined = value.tags.join(', ');
  useEffect(() => {
    setTagText((t) => (t.split(',').map((x) => x.trim()).filter(Boolean).join(', ') === joined ? t : joined));
  }, [joined]);
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Title</span><Count n={value.title.length} max={100} /></span>
        <input value={value.title} onChange={(e) => set({ title: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="yt-title" />
      </label>
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Description</span><Count n={value.description.length} max={5000} /></span>
        <textarea value={value.description} rows={5} onChange={(e) => set({ description: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="yt-description" />
      </label>
      {chapterText && (
        <div className="flex items-start justify-between gap-4">
          <div><p className={LABEL}>Add chapters to the description</p><p className={HINT}>{chapterText.split('\n').length} chapters, as YouTube timestamps.</p></div>
          <Switch label="Add chapters to the description" on={value.chapters} onChange={(v) => set({ chapters: v })} />
        </div>
      )}
      <label className="block">
        <span className={LABEL}>Tags</span>
        <input value={tagText} placeholder="podcast, interview" onChange={(e) => { setTagText(e.target.value); set({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) }); }} className={`mt-1.5 ${INPUT}`} />
        <span className={HINT}>Separate with commas.</span>
      </label>
      <label className="block">
        <span className={LABEL}>Category</span>
        <select value={value.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={`mt-1.5 ${INPUT}`}>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div>
        <p className={LABEL}>Visibility</p>
        <div className="mt-1.5"><Seg label="Visibility" value={value.privacy} onChange={(v) => set({ privacy: v })} options={[{ v: 'private', text: 'Private' }, { v: 'unlisted', text: 'Unlisted', disabled: !audited }, { v: 'public', text: 'Public', disabled: !audited }]} /></div>
        {!audited && <p className={HINT}>Private for now: YouTube has not approved Cue yet. Make it public later in YouTube Studio.</p>}
      </div>
      <div>
        <p className={LABEL}>Is it made for kids?</p>
        <div className="mt-1.5" data-testid="yt-kids"><Seg label="Made for kids" value={value.madeForKids === null ? null : value.madeForKids ? 'yes' : 'no'} onChange={(v) => set({ madeForKids: v === 'yes' })} options={[{ v: 'no', text: 'No, not made for kids' }, { v: 'yes', text: 'Yes, made for kids' }]} /></div>
        <p className={HINT}>YouTube requires an answer for every video (US children&apos;s privacy law).</p>
      </div>
      {source.hasThumbnail && (
        <div className="flex items-start justify-between gap-4">
          <div><p className={LABEL}>Use the cover as the thumbnail</p><p className={HINT}>The channel needs to be verified on YouTube for custom thumbnails.</p></div>
          <Switch label="Use the cover as the thumbnail" on={value.thumbnail} onChange={(v) => set({ thumbnail: v })} />
        </div>
      )}
      <CaptionPicker choices={source.captionChoices ?? []} value={value.captions ?? []} onChange={(captions) => set({ captions })} quota={quota} />
    </div>
  );
}

export const tiktokStart = (caption: string, audited: boolean): TiktokInput => ({ caption, mode: audited ? 'direct' : 'inbox', privacy: '', disableComment: false, disableDuet: false, disableStitch: false });

const PRIVACY_TEXT: Record<string, string> = { PUBLIC_TO_EVERYONE: 'Everyone', MUTUAL_FOLLOW_FRIENDS: 'Friends', FOLLOWER_OF_CREATOR: 'Followers', SELF_ONLY: 'Only me' };

function useCreator(account: Account, direct: boolean): { info: CreatorInfo | null; problem: string } {
  const [state, setState] = useState<{ info: CreatorInfo | null; problem: string }>({ info: null, problem: '' });
  useEffect(() => {
    if (!direct) return undefined;
    let live = true;
    void getCreatorInfo(account.id).then((r) => { if (live) setState(r.ok ? { info: r.value, problem: '' } : { info: null, problem: r.message }); });
    return () => { live = false; };
  }, [account.id, direct]);
  return state;
}

export function TiktokFields({ value, onChange, audited, account }: { value: TiktokInput; onChange: (v: TiktokInput) => void; audited: boolean; account: Account }) {
  const set = (patch: Partial<TiktokInput>) => onChange({ ...value, ...patch });
  const direct = value.mode === 'direct';
  const { info, problem } = useCreator(account, direct);
  const options = audited ? (info?.privacyOptions ?? []) : ['SELF_ONLY'];
  const toggle = (label: string, on: boolean, off: boolean | undefined, key: 'disableComment' | 'disableDuet' | 'disableStitch') => (
    <div className="flex items-center justify-between gap-4"><span className="text-[14px]">{label}{off ? ' (off for this account)' : ''}</span><Switch label={label} on={!value[key] && !off} onChange={(v) => { if (off) return; const patch: Partial<TiktokInput> = {}; patch[key] = !v; set(patch); }} /></div>
  );
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Caption</span><Count n={value.caption.length} max={2200} /></span>
        <textarea value={value.caption} rows={4} onChange={(e) => set({ caption: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="tt-caption" />
      </label>
      <div>
        <p className={LABEL}>How it goes to TikTok</p>
        <div className="mt-1.5"><Seg label="How it goes to TikTok" value={value.mode} onChange={(v) => set({ mode: v, privacy: v === 'direct' && !audited ? 'SELF_ONLY' : '' })} options={[{ v: 'inbox', text: 'Send to my drafts' }, { v: 'direct', text: audited ? 'Post now' : 'Post as Only me' }]} /></div>
        <p className={HINT}>{direct ? (audited ? 'Posts straight to your profile.' : 'Until TikTok approves Cue, direct posts are visible only to you.') : 'It waits in your TikTok inbox; open TikTok to add sounds and post it.'}</p>
      </div>
      {direct && (
        <div className="space-y-3 rounded-[14px] bg-[#F6F7F8] p-3">
          <p className="text-[14px]">{info ? <>Posting as <span className="font-medium">{info.nickname || info.username}</span></> : problem || 'Asking TikTok about this account...'}</p>
          <div>
            <p className={LABEL}>Who can see it</p>
            <div className="mt-1.5"><Seg label="Who can see it" value={value.privacy || null} onChange={(v) => set({ privacy: v })} options={options.map((o) => ({ v: o, text: PRIVACY_TEXT[o] ?? o }))} /></div>
          </div>
          {toggle('Allow comments', value.disableComment, info?.commentDisabled, 'disableComment')}
          {toggle('Allow duets', value.disableDuet, info?.duetDisabled, 'disableDuet')}
          {toggle('Allow stitches', value.disableStitch, info?.stitchDisabled, 'disableStitch')}
          <p className="text-[13px] text-[#4A4E55]">By posting, you agree to TikTok&apos;s Music Usage Confirmation.</p>
        </div>
      )}
    </div>
  );
}
