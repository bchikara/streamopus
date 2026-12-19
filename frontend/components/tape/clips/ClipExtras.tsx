'use client';

import { useMemo } from 'react';
import { CTA_DEFAULT_SEC, CTA_KINDS, HOOK_DEFAULT_SEC, HOOK_MAX_CHARS, CTA_MAX_CHARS, MUSIC_DEFAULT_LEVEL, hookSuggestions, type ClipCta, type ClipExtras, type CtaKind } from '@/lib/clips/clipExtras';
import type { ClipExtrasView, ExtrasInfo } from '@/lib/clips/extrasView';
import { clipZoomWords } from '@/lib/clips/clipZoom';
import type { Range, Word } from '@/lib/clips/adjust';
import { Switch } from '../settings/parts';
import { CHIP, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { ClipPresets } from './ClipPresets';
import { notSetUpLine } from '../states/NotSetUp';

/**
 * Make a short clip hold attention, every part optional: a hook title over
 * the first seconds, an end card ("Follow for more", the full episode, or
 * the person's own words with their handle and logo), punch-in auto-zoom on
 * emphasised words, and a music bed that ducks under the voice. Saved like
 * every other change; Keep makes them into the file.
 *
 * Reference: Opus Clip (hook title from the clip's strongest line, end screen
 * with handle), Submagic (auto zoom, background music with auto-duck, saved
 * templates), CapCut (music ducking, level slider). One row per extra with a
 * switch, the details only while it is on, a one-line note under each.
 * Hook suggestions are read from the clip's own sentences; AI writing shows
 * a calm "not set up" line until a key is added.
 */

interface Props {
  value: ClipExtras;
  info: ExtrasInfo | null;
  words: ReadonlyArray<Word>;
  range: Range;
  view: ClipExtrasView | null;
  locked: boolean;
  /** Follow the speaker is moving the crop in this shape. */
  following: boolean;
  onChange: (next: ClipExtras) => void;
}

const NOTE = 'w-full text-[12px] text-[#6B6F76]';
const LABEL = 'text-[14px] font-medium';
const seg = `${SEGMENT} !px-3 !py-1 !text-[13px]`;

function Seconds({ label, value, options, locked, onPick }: { label: string; value: number; options: number[]; locked: boolean; onPick: (s: number) => void }) {
  return (
    <div role="group" aria-label={label} className={SEGMENTED}>
      {options.map((s) => <button key={s} type="button" disabled={locked} aria-pressed={value === s} onClick={() => onPick(s)} className={seg}>{s} s</button>)}
    </div>
  );
}

function HookRow({ value, info, suggestions, locked, onChange }: { value: ClipExtras; info: ExtrasInfo | null; suggestions: string[]; locked: boolean; onChange: (next: ClipExtras) => void }) {
  const hook = value.hook;
  const set = (patch: Partial<NonNullable<ClipExtras['hook']>>) => onChange({ ...value, hook: { text: hook?.text ?? '', seconds: hook?.seconds ?? HOOK_DEFAULT_SEC, ...patch } });
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-hook">
      <Switch label="Hook title" on={Boolean(hook)} onChange={(on) => { if (!locked) onChange(on ? { ...value, hook: { text: suggestions[0] ?? '', seconds: HOOK_DEFAULT_SEC } } : { ...value, hook: undefined }); }} />
      <span className={LABEL}>Hook title</span>
      {hook && (
        <>
          <input aria-label="Hook title text" data-testid="clip-hook-text" className={`${INPUT} !py-1.5 !text-[14px]`} maxLength={HOOK_MAX_CHARS} disabled={locked} value={hook.text} placeholder="What makes someone stop scrolling" onChange={(e) => set({ text: e.target.value })} />
          <Seconds label="Hook length" value={hook.seconds} options={[1, 2, 3]} locked={locked} onPick={(s) => set({ seconds: s })} />
          {suggestions.length > 0 && (
            <div className="flex w-full flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-[#4A4E55]">From the clip:</span>
              {suggestions.map((s) => <button key={s} type="button" disabled={locked} data-testid="clip-hook-suggestion" onClick={() => set({ text: s })} className={`${CHIP} hover:ring-black ${FOCUS}`}>{s}</button>)}
            </div>
          )}
        </>
      )}
      <span className={NOTE} role="status" data-testid="clip-hook-note">
        {!hook ? 'Bold words over the first seconds, in your brand colour.'
          : info && !info.ai.available ? notSetUpLine('AI hook writing', 'The suggestions come from what is said in the clip.')
            : !hook.text ? 'Type the hook, or pick a line from the clip.' : `Shows for the first ${hook.seconds} s.`}
      </span>
    </div>
  );
}

function EndCardRow({ value, info, locked, onChange }: { value: ClipExtras; info: ExtrasInfo | null; locked: boolean; onChange: (next: ClipExtras) => void }) {
  const cta = value.cta;
  const handles = info?.brand.handles ?? [];
  const set = (patch: Partial<ClipCta>) => onChange({ ...value, cta: { kind: 'follow', text: '', handle: handles[0]?.handle ?? '', seconds: CTA_DEFAULT_SEC, logo: Boolean(info?.brand.logo), ...cta, ...patch } });
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-cta">
      <Switch label="End card" on={Boolean(cta)} onChange={(on) => { if (!locked) { if (on) set({}); else onChange({ ...value, cta: undefined }); } }} />
      <span className={LABEL}>End card</span>
      {cta && (
        <>
          <div role="group" aria-label="End card text" className={`${SEGMENTED} flex-wrap`}>
            {CTA_KINDS.map((k) => <button key={k.id} type="button" data-cta={k.id} disabled={locked} aria-pressed={cta.kind === k.id} onClick={() => set({ kind: k.id as CtaKind })} className={seg}>{k.label}</button>)}
          </div>
          {cta.kind === 'custom' && <input aria-label="End card words" data-testid="clip-cta-text" className={`${INPUT} !py-1.5 !text-[14px]`} maxLength={CTA_MAX_CHARS} disabled={locked} value={cta.text} placeholder="New episode every Tuesday" onChange={(e) => set({ text: e.target.value })} />}
          {handles.length > 0
            ? (
              <select aria-label="Handle on the end card" disabled={locked} value={cta.handle} onChange={(e) => set({ handle: e.target.value })} className={`${INPUT} !w-auto !py-1.5 !text-[14px]`}>
                <option value="">No handle</option>
                {handles.map((h) => <option key={h.platform} value={h.handle}>{h.label}: {h.handle}</option>)}
              </select>
            )
            : <input aria-label="Handle on the end card" className={`${INPUT} !w-48 !py-1.5 !text-[14px]`} disabled={locked} value={cta.handle} placeholder="@yourhandle" maxLength={60} onChange={(e) => set({ handle: e.target.value })} />}
          <Seconds label="End card length" value={cta.seconds} options={[2, 2.5, 3]} locked={locked} onPick={(s) => set({ seconds: s })} />
          {info?.brand.logo && (
            <label className="flex items-center gap-2 text-[13px]">
              <Switch label="Show your logo" on={cta.logo} onChange={(on) => { if (!locked) set({ logo: on }); }} /> Logo
            </label>
          )}
        </>
      )}
      <span className={NOTE} role="status">
        {!cta ? 'A call to action over the last seconds.'
          : `Over the last ${cta.seconds} s.${info?.brand.logo ? '' : ' Add a logo to your brand kit to show it here.'}${handles.length ? '' : ' Handles in your brand kit show up here to pick.'}`}
      </span>
    </div>
  );
}

function ZoomRow({ value, view, following, locked, onChange }: { value: ClipExtras; view: ClipExtrasView | null; following: boolean; locked: boolean; onChange: (next: ClipExtras) => void }) {
  const count = view?.moments.length ?? 0;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-zoom">
      <Switch label="Auto-zoom" on={Boolean(value.zoom)} onChange={(on) => { if (!locked) onChange({ ...value, zoom: on || undefined }); }} />
      <span className={LABEL}>Auto-zoom</span>
      <span className={NOTE} role="status" data-testid="clip-zoom-note" data-moments={count}>
        {!value.zoom ? 'Short punch-ins on the words said with the most weight.'
          : count === 0 ? 'Nothing stands out enough in this part, so the picture stays still.'
            : `${count} punch-in${count === 1 ? '' : 's'} on emphasised words${following ? ', closing in where the crop follows the speaker' : ''}. See them in the shape view.`}
      </span>
    </div>
  );
}

function MusicRow({ value, info, locked, onChange }: { value: ClipExtras; info: ExtrasInfo | null; locked: boolean; onChange: (next: ClipExtras) => void }) {
  const music = value.music;
  const sounds = info?.sounds ?? [];
  const pick = (file: string) => {
    const s = sounds.find((x) => x.file === file);
    onChange({ ...value, music: s ? { file: s.file, name: s.name, level: music?.level ?? MUSIC_DEFAULT_LEVEL, duck: music?.duck ?? true } : undefined });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="clip-music">
      <span className={LABEL}>Music</span>
      <select aria-label="Music" disabled={locked || sounds.length === 0} value={music?.file ?? ''} onChange={(e) => pick(e.target.value)} className={`${INPUT} !w-auto !py-1.5 !text-[14px]`}>
        <option value="">None</option>
        {sounds.map((s) => <option key={s.file} value={s.file}>{s.name}</option>)}
      </select>
      {music && (
        <>
          <label className="flex items-center gap-2 text-[13px] text-[#4A4E55]">
            Level
            <input type="range" min={5} max={100} step={5} disabled={locked} aria-label="Music level" value={Math.round(music.level * 100)} onChange={(e) => onChange({ ...value, music: { ...music, level: Number(e.target.value) / 100 } })} className="accent-black" />
            <span className="w-9 tabular-nums">{Math.round(music.level * 100)}%</span>
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <Switch label="Lower under speech" on={music.duck} onChange={(on) => { if (!locked) onChange({ ...value, music: { ...music, duck: on } }); }} /> Lower under speech
          </label>
        </>
      )}
      <span className={NOTE} role="status">
        {sounds.length === 0 ? 'Upload music in the editor or your asset library to use it here.'
          : !music ? 'A bed under the voice, faded in and out.'
            : music.duck ? 'Dips while someone talks and comes back in the pauses.' : 'Plays at one level the whole way.'}
      </span>
    </div>
  );
}

/** The extras rows and presets. */
export function ClipExtrasPanel({ value, info, words, range, view, locked, following, onChange }: Props) {
  const suggestions = useMemo(() => hookSuggestions(clipZoomWords(words, range.startSec, range.endSec)), [words, range.startSec, range.endSec]);
  return (
    <section aria-label="Hook, end card, zoom and music" className="space-y-3 rounded-[16px] border border-[#E3E5E8] bg-white p-3" data-testid="clip-extras">
      <HookRow value={value} info={info} suggestions={suggestions} locked={locked} onChange={onChange} />
      <EndCardRow value={value} info={info} locked={locked} onChange={onChange} />
      <ZoomRow value={value} view={view} following={following} locked={locked} onChange={onChange} />
      <MusicRow value={value} info={info} locked={locked} onChange={onChange} />
      <ClipPresets value={value} suggestion={suggestions[0] ?? ''} locked={locked} onApply={onChange} />
    </section>
  );
}
