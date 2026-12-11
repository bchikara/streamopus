'use client';

import { useEffect, useState } from 'react';
import { BTN_PRIMARY, SEGMENT, SEGMENTED } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { PlatformMark } from './PlatformMark';
import { HowToConnect } from '../help/HowToConnect';
import { streamGuideId } from '@/lib/help/connectGuideTypes';
import { FIXED_URL, KEY_HELP, SUGGESTED_URL, canSignIn, limitText, limitWarning, newDestination, outputOf, PLATFORMS, PLATFORM_NAME, type DestinationDraft, type Platform, type SetupDraft } from './api';
import { ConnectMode, SignedInFields, type Publishing } from './SignedInDestination';
import { usePublishing } from '@/lib/social/usePublishing';
import { MusicOutRow } from './MusicOutRow';

/**
 * Edit one setup: its name, quality and destinations. A destination needs a
 * platform and a stream key; the stream URL fills itself in where the
 * platform's address never changes (and is suggested where it usually is the
 * same). Saved keys stay hidden ("•••• 1234"). Each destination says the most
 * its platform takes, and one calm line when this setup would send more
 * (Restream and OBS warn the same way before going live, not after).
 * YouTube and Twitch can instead go live by signing in (SignedInDestination).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const FIELD = 'w-full rounded-[12px] border border-[#C9CDD2] bg-white px-3 py-2.5 text-[15px] outline-none focus:border-black';

/** A new platform for a row: signing in where this server can, else a key. */
const switchPlatform = (d: DestinationDraft, p: Platform, pub: Publishing): DestinationDraft => ({
  ...newDestination(p, canSignIn(p) && Boolean(pub.platforms?.[p]?.setUp)), id: d.id, label: d.label,
});

function KeyFields({ d, onChange }: { d: DestinationDraft; onChange: (d: DestinationDraft) => void }) {
  const fixed = FIXED_URL[d.platform];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-[13px] text-[#6B6F76]">Stream URL
        {fixed
          ? <span className="mt-1 block truncate rounded-[12px] bg-[#F5F6F7] px-3 py-2.5 text-[15px] text-[#4A4E55]">{fixed}</span>
          : <input value={d.rtmpUrl} onChange={(e) => onChange({ ...d, rtmpUrl: e.target.value })} placeholder={SUGGESTED_URL[d.platform] ?? 'rtmps://…'} className={`${FIELD} mt-1`} />}
      </label>
      <label className="block text-[13px] text-[#6B6F76]">Stream key
        <input type="password" autoComplete="off" value={d.streamKey} onChange={(e) => onChange({ ...d, streamKey: e.target.value })} placeholder={d.keyLast4 ? `Saved, ends in ${d.keyLast4}. Paste to replace.` : 'Paste your stream key'} className={`${FIELD} mt-1`} />
      </label>
    </div>
  );
}

function DestinationRow({ d, quality, pub, onChange, onRemove }: { d: DestinationDraft; quality: SetupDraft['quality']; pub: Publishing; onChange: (d: DestinationDraft) => void; onRemove: () => void }) {
  const signIn = canSignIn(d.platform) ? d.platform : null;
  const byAccount = signIn !== null && d.mode === 'account';
  const limit = limitText(d.platform);
  const warning = limitWarning(d.platform, outputOf(quality, d.format));
  return (
    <li className="rounded-[16px] border-[1.5px] border-black bg-white p-4">
      {/* Wraps at phone width: the label moves to its own line instead of pushing the page sideways. */}
      <div className="flex flex-wrap items-center gap-3">
        <PlatformMark platform={d.platform} className="h-8 w-8" />
        <select aria-label="Platform" value={d.platform} onChange={(e) => onChange(switchPlatform(d, e.target.value as Platform, pub))} className={`${FIELD} !w-auto`}>
          {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_NAME[p]}</option>)}
        </select>
        <div role="radiogroup" aria-label="Canvas for this destination" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true })} className="flex shrink-0 rounded-full bg-[#F1F2F4] p-0.5">
          {([['landscape', '16:9', 'Send the landscape 16:9 version'], ['portrait', '9:16', 'Send the vertical 9:16 version (TikTok, Reels, Shorts)'], ['square', '1:1', 'Send the square 1:1 version (feed posts)']] as const).map(([f, label, hint]) => (
            <button key={f} type="button" role="radio" aria-checked={d.format === f} tabIndex={d.format === f ? 0 : -1} onClick={() => onChange({ ...d, format: f })} title={hint}
              className={`rounded-full px-2.5 py-1.5 text-[13px] font-medium ${d.format === f ? 'bg-black text-white' : 'text-[#4A4E55] hover:text-black'} ${FOCUS}`}>{label}</button>
          ))}
        </div>
        <input aria-label="Label (optional)" value={d.label} onChange={(e) => onChange({ ...d, label: e.target.value })} placeholder="Label, e.g. Main channel" className={`${FIELD} min-w-[10rem] flex-1`} />
        <button type="button" onClick={onRemove} aria-label={`Remove ${PLATFORM_NAME[d.platform]}`} className={`ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#6B6F76] hover:bg-[#F5F6F7] hover:text-black ${FOCUS}`}><Trash2 size={16} aria-hidden /></button>
      </div>
      <div className="mt-3 space-y-3">
        {signIn && <ConnectMode d={d} platform={signIn} onChange={onChange} />}
        {byAccount && signIn ? <SignedInFields d={d} platform={signIn} pub={pub} onChange={onChange} /> : <KeyFields d={d} onChange={onChange} />}
      </div>
      {(!byAccount || limit) && (
        <p className="mt-2 text-[13px] text-[#6B6F76]">
          {byAccount ? '' : `${KEY_HELP[d.platform]} `}{limit ?? ''}
          {!byAccount && <HowToConnect guide={streamGuideId(d.platform)} className="ml-1 align-baseline" />}
        </p>
      )}
      {warning && (
        <p role="status" data-testid="platform-limit-warning" className="mt-2 flex items-start gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">
          <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />{warning}
        </p>
      )}
    </li>
  );
}

export function SetupEditor({ initial, saving, error, onSave, onDelete, onMakeDefault, isDefault }: {
  initial: SetupDraft; saving: boolean; error: string | null; isDefault: boolean;
  onSave: (d: SetupDraft) => void; onDelete?: () => void; onMakeDefault?: () => void;
}) {
  const [draft, setDraft] = useState<SetupDraft>(initial);
  const pub = usePublishing();
  const { reload } = pub;
  // Connecting an account opens a new tab; coming back here picks the new account up.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [reload]);
  const setDest = (i: number, d: DestinationDraft) => setDraft((s) => ({ ...s, destinations: s.destinations.map((x, n) => (n === i ? d : x)) }));
  const add = () => setDraft((s) => ({ ...s, destinations: [...s.destinations, newDestination('youtube', Boolean(pub.platforms?.youtube.setUp))] }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(draft); }} className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="block text-[13px] text-[#6B6F76]">Name
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Weekly stream, Podcast to YouTube" className={`${FIELD} mt-1 text-[17px]`} />
        </label>
        <fieldset className="text-[13px] text-[#6B6F76]">
          <legend>Quality</legend>
          <div className={`mt-1 ${SEGMENTED}`}>
            {(['720p', '1080p'] as const).map((q) => (
              <button key={q} type="button" aria-pressed={draft.quality === q} onClick={() => setDraft({ ...draft, quality: q })} className={SEGMENT}>{q}</button>
            ))}
          </div>
        </fieldset>
      </div>

      <section aria-label="Destinations">
        <h2 className="text-[17px] font-medium">Where it goes</h2>
        <p className="mt-1 text-[15px] text-[#4A4E55]">Going live with this setup sends your show to every destination at once.</p>
        <ul className="mt-4 space-y-3">
          {draft.destinations.map((d, i) => <DestinationRow key={d.id ?? `new-${i}`} d={d} quality={draft.quality} pub={pub} onChange={(nd) => setDest(i, nd)} onRemove={() => setDraft((s) => ({ ...s, destinations: s.destinations.filter((_, n) => n !== i) }))} />)}
        </ul>
        <button type="button" onClick={add} className={`mt-3 flex items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-[#9AA0A8] px-4 py-2 text-[15px] font-medium hover:border-black ${FOCUS}`}><Plus size={16} aria-hidden /> Add a destination</button>
      </section>

      <MusicOutRow draft={draft} onChange={(musicOut) => setDraft((s) => ({ ...s, musicOut }))} />

      {error && <p role="alert" className="rounded-[12px] bg-[#FFF1EE] px-4 py-3 text-[15px] text-[#C42A14]">{error}</p>}
      <div className="flex flex-wrap items-center gap-3 border-t border-[#E3E5E8] pt-6">
        <button type="submit" disabled={saving} aria-busy={saving || undefined} className={BTN_PRIMARY}>{saving ? 'Saving…' : 'Save setup'}</button>
        {onMakeDefault && !isDefault && <button type="button" onClick={onMakeDefault} className={`rounded-full border-[1.5px] border-black px-5 py-3 text-[15px] font-medium hover:bg-black hover:text-white ${FOCUS}`}>Use by default</button>}
        {onDelete && <button type="button" onClick={onDelete} className={`ml-auto rounded-full px-4 py-3 text-[15px] font-medium text-[#C42A14] hover:bg-[#FFF1EE] ${FOCUS}`}>Delete setup</button>}
      </div>
    </form>
  );
}
