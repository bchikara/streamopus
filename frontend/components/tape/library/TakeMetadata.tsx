'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, PenLine, RotateCcw } from 'lucide-react';
import { BTN_PRIMARY_SM, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { LIMITS, useTakeMetadata, type Metadata, type MetadataEdit, type Platform } from './metadataData';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { NotSetUp } from '../states/NotSetUp';

/**
 * "Titles & description" under the take's chapters: Cue writes title
 * options, a description, tags and a version per platform from the
 * transcript; the owner picks a title, edits and copies.
 *
 * Patterns borrowed: Descript's one-click show notes from the transcript
 * (written in place, editable, never auto-run because it costs money); Opus
 * Clip's per-platform caption with its own copy button; YouTube Studio's
 * counters against each limit (0/100, 0/5000) and tags judged by their total
 * length. When the server has no AI key the card says so in one calm grey
 * line, with no disabled button pretending something broke, and offers a
 * starter draft from the transcript's own words instead (Descript's
 * "write it yourself, here's a start"): marked as not AI, same limits.
 * Six platforms (Opus Clip and Repurpose write per network): YouTube,
 * TikTok, Instagram, Facebook, LinkedIn, X. A draft for review only; this
 * card never posts.
 */

const PLATFORMS: Array<{ id: Platform; label: string }> = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'x', label: 'X' },
];
const SMALL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }, () => undefined); };
  return (
    <button type="button" onClick={copy} disabled={!text} aria-label={`Copy ${label}`} className={SMALL}>
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Field({ label, value, limit, rows, onSave }: { label: string; value: string; limit: number; rows?: number; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const over = text.length > limit;
  const commit = () => { if (text !== value && !over) onSave(text); };
  const common = { value: text, 'aria-label': label, onChange: (e: { target: { value: string } }) => setText(e.target.value), onBlur: commit };
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold">{label}</span>
        <span className="flex items-center gap-2">
          <span className={`text-[12px] tabular-nums ${over ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{text.length}/{limit}</span>
          <CopyButton text={text} label={label} />
        </span>
      </div>
      {rows
        ? <textarea {...common} rows={rows} className={`${INPUT} !text-[14px] leading-relaxed`} />
        : <input {...common} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} className={`${INPUT} !py-2 !text-[14px]`} />}
      {over && <p className="mt-1 text-[12px] text-[#C42A14]">Too long for {label.split(' ')[0]}; shorten it to save.</p>}
    </div>
  );
}

function TitlePicker({ m, onPick }: { m: Metadata; onPick: (t: string) => void }) {
  return (
    <fieldset className="mt-3">
      <legend className="mb-1 text-[13px] font-semibold">Pick a title</legend>
      <ul className="space-y-1">
        {m.titles.map((t) => {
          const on = t === m.chosenTitle;
          return (
            <li key={t}>
              <button type="button" role="radio" aria-checked={on} onClick={() => !on && onPick(t)}
                className={`flex w-full items-start gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[14px] ${on ? 'bg-black text-white' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                <span className={`mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] ${on ? 'border-[#C7F000] bg-[#C7F000]' : 'border-black'}`} aria-hidden />
                {t}
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

function PlatformCopy({ m, platform, save }: { m: Metadata; platform: Platform; save: (e: MetadataEdit) => void }) {
  const p = m.platforms;
  if (platform === 'tiktok') return <Field label="TikTok caption" value={p.tiktok.caption} limit={LIMITS.tiktokCaption} rows={5} onSave={(caption) => save({ platforms: { tiktok: { caption } } })} />;
  if (platform === 'linkedin') return <Field label="LinkedIn post" value={p.linkedin.post} limit={LIMITS.linkedinPost} rows={9} onSave={(post) => save({ platforms: { linkedin: { post } } })} />;
  if (platform === 'instagram') return <Field label="Instagram caption" value={p.instagram?.caption ?? ''} limit={LIMITS.instagramCaption} rows={6} onSave={(caption) => save({ platforms: { instagram: { caption } } })} />;
  if (platform === 'x') return <Field label="X post" value={p.x?.post ?? ''} limit={LIMITS.xPost} rows={3} onSave={(post) => save({ platforms: { x: { post } } })} />;
  if (platform === 'facebook') {
    return (
      <>
        <Field label="Facebook title" value={p.facebook?.title ?? ''} limit={LIMITS.facebookTitle} onSave={(title) => save({ platforms: { facebook: { title } } })} />
        <Field label="Facebook description" value={p.facebook?.description ?? ''} limit={LIMITS.facebookDescription} rows={6} onSave={(description) => save({ platforms: { facebook: { description } } })} />
      </>
    );
  }
  const tags = p.youtube.tags.join(', ');
  return (
    <>
      <Field label="YouTube title" value={p.youtube.title} limit={LIMITS.youtubeTitle} onSave={(title) => save({ platforms: { youtube: { title } } })} />
      <Field label="YouTube description" value={p.youtube.description} limit={LIMITS.youtubeDescription} rows={9} onSave={(description) => save({ platforms: { youtube: { description } } })} />
      <Field label="YouTube tags" value={tags} limit={LIMITS.youtubeTags} onSave={(v) => save({ platforms: { youtube: { tags: v.split(',').map((t) => t.trim()).filter(Boolean) } } })} />
      {m.chaptersIncluded && <p className="mt-1 text-[12px] text-[#6B6F76]">The chapters above are at the end of the description as timestamps.</p>}
    </>
  );
}

function Draft({ m, save }: { m: Metadata; save: (e: MetadataEdit) => void }) {
  const [platform, setPlatform] = useState<Platform>('youtube');
  // Picking a title makes it the YouTube title too, the one place a title is pasted.
  const pick = (t: string) => save({ chosenTitle: t, platforms: { youtube: { title: t } } });
  return (
    <>
      <TitlePicker m={m} onPick={pick} />
      <div role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Platform" className={`mt-4 w-fit ${SEGMENTED}`}>
        {PLATFORMS.map((x) => <button key={x.id} type="button" role="radio" aria-checked={platform === x.id} onClick={() => setPlatform(x.id)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{x.label}</button>)}
      </div>
      <PlatformCopy m={m} platform={platform} save={save} />
      {m.transcriptMode === 'summarised' && <p className="mt-2 text-[12px] text-[#6B6F76]">A long take: written from a summary of each part of the transcript.</p>}
    </>
  );
}

export function TakeMetadata({ takeId, transcriptStatus }: { takeId: string; transcriptStatus: string }) {
  const { s, generate, save, cancelReplace } = useTakeMetadata(takeId);
  if (!s.loaded) return null;
  const m = s.metadata;
  const transcriptReady = transcriptStatus === 'ready' || transcriptStatus === 'completed';
  return (
    <section aria-label="Titles and description" data-testid="take-metadata" className="mt-6 rounded-[20px] bg-[#F6F7F8] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[14px] font-semibold"><PenLine size={14} aria-hidden /> Titles &amp; description</h3>
        {m && s.available && !s.askReplace && (
          <button type="button" disabled={s.busy} onClick={() => void generate(false)} className={SMALL}>
            {s.busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <RotateCcw size={13} aria-hidden />} Write again
          </button>
        )}
      </div>
      {!s.available && (
        <NotSetUp testId="metadata-unavailable" className="mt-2 text-[14px] text-[#4A4E55]" what="AI writing" fallback={m ? 'The last draft is below.' : 'Cue can still start a draft from the transcript.'} />
      )}
      {!s.available && transcriptReady && !s.askReplace && (
        <button type="button" disabled={s.busy} onClick={() => void generate(false, 'starter')} data-testid="metadata-starter" className={`mt-3 ${m ? SMALL : BTN_PRIMARY_SM}`}>
          {s.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {m ? 'Start again from the transcript' : 'Start a draft from the transcript'}
        </button>
      )}
      {s.available && !m && !transcriptReady && <p className="mt-2 text-[14px] text-[#4A4E55]">Once the transcript is ready, Cue can write titles, a description and tags from it.</p>}
      {s.available && !m && transcriptReady && (
        <div className="mt-2">
          <p className="text-[14px] text-[#4A4E55]">Title options, a description, tags, and a version for YouTube, TikTok, Instagram, Facebook, LinkedIn and X, written from what was said.</p>
          <button type="button" disabled={s.busy} onClick={() => void generate(false)} className={`mt-3 ${BTN_PRIMARY_SM}`}>
            {s.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {s.busy ? 'Writing…' : 'Write titles & description'}
          </button>
        </div>
      )}
      {s.askReplace && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#4A4E55]" role="group" aria-label="Write again">
          This replaces your changes with a new draft.
          <button type="button" onClick={() => void generate(true, s.available ? 'ai' : 'starter')} className={SMALL}>Replace</button>
          <button type="button" onClick={cancelReplace} className={SMALL}>Keep mine</button>
        </p>
      )}
      {m && !m.edited && (
        <p className="mt-1 text-[13px] text-[#6B6F76]" data-testid="metadata-source" data-source={m.source ?? 'ai'}>
          {m.source === 'starter' ? 'A starter from the transcript\u2019s own words, not AI. Edit it before you post.' : 'A draft from the transcript. Read it before you post.'}
        </p>
      )}
      {m && <Draft m={m} save={(e) => void save(e)} />}
      {s.error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{s.error}</p>}
      <span role="status" className="sr-only">{s.saved ? 'Saved' : s.busy ? 'Writing' : ''}</span>
    </section>
  );
}
