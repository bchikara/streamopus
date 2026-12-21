'use client';

import { useState } from 'react';
import { History, Loader2, Podcast } from 'lucide-react';
import { FOCUS } from '../../ui';
import type { Draft, EpisodeOption } from './repurposeData';
import { SMALL } from './DraftEditor';
import { versionLabel } from './repurposeText';

/**
 * Earlier versions of a draft and, for show notes, the podcast episode to
 * put them in. History follows Google Docs / Notion page history in its
 * lightest form: a folded list of earlier texts, each with Restore (the
 * current text is kept, so a restore is never a loss). The episode push
 * follows Buzzsprout and Transistor, where show notes are the episode
 * description: one button, then a quiet line saying where they went.
 */

export function Versions({ draft, onRestore }: { draft: Draft; onRestore: (index: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!draft.versions.length) return null;
  return (
    <div className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={SMALL}>
        <History size={13} aria-hidden /> Earlier versions ({draft.versions.length})
      </button>
      {open && (
        <ul aria-label="Earlier versions" className="mt-2 tape-list divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8] bg-white">
          {draft.versions.map((v) => (
            <li key={`${v.index}-${v.savedAt}`} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{versionLabel(v.savedAt, v.source)}</span>
                <span className="block truncate text-[12px] text-[#6B6F76]">{v.preview}</span>
              </span>
              <button type="button" onClick={() => { onRestore(v.index); setOpen(false); }} className={SMALL}>Restore</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface EpisodePushProps {
  draft: Draft;
  episodes: EpisodeOption[];
  pushing: boolean;
  onPush: (episodeId: string) => void;
}

export function EpisodePush({ draft, episodes, pushing, onPush }: EpisodePushProps) {
  const [pick, setPick] = useState(draft.pushedTo?.episodeId ?? episodes[0]?.id ?? '');
  const [confirm, setConfirm] = useState(false);
  if (!episodes.length) {
    return <p className="mt-3 text-[13px] text-[#6B6F76]">Make a podcast episode from this take and these notes can go straight into its description.</p>;
  }
  const chosen = episodes.find((e) => e.id === pick);
  const pushed = draft.pushedTo && episodes.find((e) => e.id === draft.pushedTo?.episodeId);
  const send = () => {
    if (chosen?.hasNotes && !confirm && draft.pushedTo?.episodeId !== chosen.id) { setConfirm(true); return; }
    setConfirm(false);
    onPush(pick);
  };
  return (
    <div className="mt-4 rounded-[14px] border border-[#E3E5E8] bg-white p-3" data-testid="episode-push">
      <p className="flex items-center gap-1.5 text-[13px] font-semibold"><Podcast size={13} aria-hidden /> Podcast episode</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {episodes.length > 1 && (
          <select aria-label="Episode" value={pick} onChange={(e) => { setPick(e.target.value); setConfirm(false); }} className={`rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] ${FOCUS}`}>
            {episodes.map((e) => <option key={e.id} value={e.id}>{e.podcastTitle ? `${e.podcastTitle}: ` : ''}{e.title}</option>)}
          </select>
        )}
        {episodes.length === 1 && <span className="text-[13px] text-[#4A4E55]">{chosen?.title}</span>}
        <button type="button" disabled={pushing || !pick} onClick={send} className={SMALL}>
          {pushing && <Loader2 size={13} className="animate-spin" aria-hidden />} {confirm ? 'Replace its description' : 'Put in episode description'}
        </button>
        {confirm && <button type="button" onClick={() => setConfirm(false)} className={SMALL}>Cancel</button>}
      </div>
      {confirm && <p className="mt-2 text-[12px] text-[#4A4E55]">This episode already has a description. These notes will replace it.</p>}
      {pushed && draft.pushedTo && !confirm && (
        <p role="status" className="mt-2 text-[12px] text-[#6B6F76]">In the description of “{pushed.title}” since {versionLabel(draft.pushedTo.at, 'owner').replace(' · You', '')}. Changes here are not sent until you put them in again.</p>
      )}
    </div>
  );
}
