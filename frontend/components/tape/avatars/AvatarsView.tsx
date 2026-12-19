'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, Sparkles, Trash2, UserRound } from 'lucide-react';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_DANGER_SM, CARD_NEW, CARD_PICK, CHIP, ICON_BTN_SM, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { NotSetUp } from '../states/NotSetUp';
import { RowsSkeleton } from '../states/Skeleton';
import { useLibrary } from '../library/data';
import { useVoices } from '../library/voicesData';
import { MakeAvatarDialog } from './MakeAvatarDialog';
import { deleteAvatar, getAvatarVideos, getAvatars, makeVideo } from '@/lib/avatars/avatarApi';
import { avatarLine, isWorking, newRequestKey, scriptLine, SCRIPT_MAX, videoLine, type AvatarItem, type AvatarsState, type AvatarVideoItem } from '@/lib/avatars/avatarView';

/**
 * Library > Avatar: "make a video from text with your avatar".
 *
 * References (design-inspiration, 2026-12-01):
 * - Synthesia's editor: presenter, script and voice on one screen with one
 *   Generate button; no wizard. Adopted: the three choices sit together and
 *   one lime "Make video" starts it.
 * - HeyGen: personal avatars and stock avatars in one picker, "Create avatar"
 *   as the first card; a personal avatar needs a consent step first.
 *   Adopted: own avatars, then stock, with "Make my avatar" as a dashed card
 *   that opens the consent dialog (MakeAvatarDialog).
 * - Descript / Vercel deploys: a long job's state lives on its row in the
 *   list (waiting, % made, saving, done, failed with the reason), never a
 *   blocking modal or a bar that fills toward failure. Adopted for the
 *   video list; a finished one links to its take in the Library.
 * Every video is marked "AI-generated" on its row (and in the file).
 * Off without a provider key: one calm NotSetUp line, nothing faked.
 */

const POLL_MS = 5000;

function VideoRow({ v }: { v: AvatarVideoItem }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="avatar-video-row">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{v.title}</p>
        <p className={`text-[13px] ${v.status === 'failed' ? 'text-[#B42318]' : 'text-[#4A4E55]'}`} aria-live="polite">
          {isWorking(v) && <Loader2 size={13} className="mr-1 inline animate-spin" aria-hidden />}
          {videoLine(v)} · {v.avatar.name}
        </p>
      </div>
      <span className={CHIP} data-testid="avatar-ai-label">AI-generated</span>
      {v.status === 'ready' && v.recordingId && <Link href={`/dashboard/library?show=${encodeURIComponent(v.projectId)}`} className={BTN_SECONDARY}>Open in Library</Link>}
    </li>
  );
}

function AvatarCard({ a, picked, onPick, onDelete }: { a: AvatarItem; picked: boolean; onPick: () => void; onDelete?: () => void }) {
  const usable = a.status === 'ready';
  return (
    <div className="relative">
      <button type="button" aria-pressed={picked} disabled={!usable} onClick={onPick} className={`flex w-full items-center gap-3 text-left disabled:opacity-70 ${CARD_PICK}`}>
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-[#1A1C1F] text-white">
          {/* eslint-disable-next-line @next/next/no-img-element -- provider preview images, any host */}
          {a.previewImageUrl ? <img src={a.previewImageUrl} alt="" className="h-full w-full object-cover" /> : <UserRound size={22} aria-hidden />}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{a.name}</span>
          <span className="block text-[13px] text-[#4A4E55]">{avatarLine(a)}</span>
        </span>
      </button>
      {onDelete && <button type="button" onClick={onDelete} aria-label={`Delete ${a.name}`} className={`absolute right-2 top-2 ${ICON_BTN_SM}`}><Trash2 size={15} aria-hidden /></button>}
    </div>
  );
}

interface WhoProps {
  state: AvatarsState; picked: AvatarItem | null; onPick: (a: AvatarItem) => void; onMakeOwn: () => void;
  onNote: (m: string) => void; onDeleted: (id: string) => void;
}

/** Own avatars, then stock, with "Make my avatar" first (HeyGen's picker). Delete asks inline: "Delete?" [Delete] [Keep]. */
function WhoSaysIt({ state, picked, onPick, onMakeOwn, onNote, onDeleted }: WhoProps) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  async function remove(id: string) {
    const r = await deleteAvatar(id);
    setConfirmDelete(null);
    if (!r.ok) { onNote(r.message); return; }
    onDeleted(id);
  }
  return (
    <div>
      <h2 className="font-tape-display text-[22px] font-medium">Who says it</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {state.consent && (
          <button type="button" onClick={onMakeOwn} className={`flex items-center gap-3 p-3 text-left ${CARD_NEW}`} data-testid="avatar-make-own">
            <span className="grid h-14 w-14 place-items-center rounded-[14px] bg-[#F6F7F8]"><Plus size={20} aria-hidden /></span>
            <span><span className="block font-medium">Make my avatar</span><span className="block text-[13px] text-[#4A4E55]">From a short clip of you</span></span>
          </button>
        )}
        {[...state.own, ...state.stock].map((a) => (
          <div key={`${a.kind}-${a.id}`}>
            <AvatarCard a={a} picked={picked?.id === a.id} onPick={() => onPick(a)} onDelete={a.kind === 'own' ? () => setConfirmDelete(a.id) : undefined} />
            {confirmDelete === a.id && (
              <div className="mt-1 flex items-center gap-2 text-[13px]">
                <span>Delete it here and at {state.provider}?</span>
                <button type="button" onClick={() => { void remove(a.id); }} className={BTN_DANGER_SM}>Delete</button>
                <button type="button" autoFocus onClick={() => setConfirmDelete(null)} className={BTN_SECONDARY}>Keep</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

interface VoiceProps {
  voice: string; setVoice: (v: string) => void; voices: ReturnType<typeof useVoices>;
  show: string; setShow: (v: string) => void; shows: Array<{ id: string; name: string }>;
}

/** The avatar's own voice (cloned from the clip) or one of Cue's AI voices, and the show the video is saved to. */
function VoiceAndShow({ voice, setVoice, voices, show, setShow, shows }: VoiceProps) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div>
        <span className="block text-[14px] font-medium">Voice</span>
        <div role="radiogroup" aria-label="Voice" className={`mt-1 ${SEGMENTED}`}>
          <button type="button" role="radio" aria-checked={voice === 'avatar'} onClick={() => setVoice('avatar')} className={SEGMENT}>Avatar&apos;s own</button>
          <button type="button" role="radio" aria-checked={voice !== 'avatar'} disabled={!voices.available || !voices.voices?.length} onClick={() => setVoice(voices.voices?.[0]?.id ?? 'avatar')} className={SEGMENT}>Cue AI voice</button>
        </div>
      </div>
      {voice !== 'avatar' && (
        <select aria-label="Cue AI voice" value={voice} onChange={(e) => setVoice(e.target.value)} className={`w-auto ${INPUT}`}>
          {(voices.voices ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      )}
      <label>
        <span className="block text-[14px] font-medium">Save to show</span>
        <select value={show} onChange={(e) => setShow(e.target.value)} className={`mt-1 w-auto ${INPUT}`} data-testid="avatar-show">
          {shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
    </div>
  );
}

function useAvatarData() {
  const [state, setState] = useState<AvatarsState | null>(null);
  const [videos, setVideos] = useState<AvatarVideoItem[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [a, v] = await Promise.all([getAvatars(), getAvatarVideos()]);
    if (a.ok) setState(a.value); else setError(a.message);
    if (v.ok) setVideos(v.value);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const working = videos.some(isWorking) || Boolean(state?.own.some((o) => o.status === 'training'));
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => { void load(); }, POLL_MS);
    return () => window.clearInterval(id);
  }, [working, load]);
  return { state, setState, videos, setVideos, error, load };
}

/** Before the maker shows: loading, could not load (calm, with Try again), or coming soon to Cue (one grey line, lib/availability.ts wording). */
function AvatarGate({ state, error, onRetry }: { state: AvatarsState | null; error: string; onRetry: () => void }) {
  if (error && !state) {
    return (
      <div className="mt-10 flex flex-wrap items-center gap-3" role="status">
        <p className="text-[15px] text-[#4A4E55]">{error}</p>
        <button type="button" onClick={onRetry} className={BTN_SECONDARY}>Try again</button>
      </div>
    );
  }
  if (!state) return <div className="mt-10"><RowsSkeleton label="Loading your avatars" rows={3} /></div>;
  return <div className="mt-10"><NotSetUp what="AI avatars" plural testId="avatars-not-set-up" fallback="Your recordings and other tools work as usual." className="text-[15px] text-[#4A4E55]" /></div>;
}

function VideoList({ videos }: { videos: AvatarVideoItem[] }) {
  return (
    <section aria-label="Your avatar videos">
      <h2 className="font-tape-display text-[22px] font-medium">Your avatar videos</h2>
      {videos.length === 0
        ? <p className="mt-3 text-[15px] text-[#4A4E55]">Videos you make show up here and in your Library, marked AI-generated.</p>
        : <ul className={`mt-3 ${LIST_CARD}`}>{videos.map((v) => <VideoRow key={v.id} v={v} />)}</ul>}
    </section>
  );
}

export function AvatarsView() {
  const { state, setState, videos, setVideos, error, load } = useAvatarData();
  const library = useLibrary();
  const voices = useVoices();
  const [picked, setPicked] = useState<AvatarItem | null>(null);
  const [script, setScript] = useState('');
  const [voice, setVoice] = useState<'avatar' | string>('avatar');
  const [show, setShow] = useState('');
  const [making, setMaking] = useState(false);
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState(false);
  const requestKey = useRef(newRequestKey());
  const shows = useMemo(() => library.data?.shows ?? [], [library.data]);
  useEffect(() => { if (!show && shows[0]) setShow(shows[0].id); }, [show, shows]);

  if (!state?.available) return <AvatarGate state={state} error={error} onRetry={() => { void load(); }} />;

  const ready = Boolean(picked && script.trim() && show) && !making && script.length <= SCRIPT_MAX;

  async function submit() {
    if (!picked) return;
    setMaking(true);
    setNote('');
    const r = await makeVideo({
      requestKey: requestKey.current, projectId: show, script, avatar: { kind: picked.kind, id: picked.id },
      voice: voice === 'avatar' ? { source: 'provider', id: 'avatar' } : { source: 'cue', id: voice },
    });
    setMaking(false);
    if (!r.ok) { setNote(r.message); return; }
    requestKey.current = newRequestKey();
    setScript('');
    setVideos((list) => [r.value, ...list.filter((x) => x.id !== r.value.id)]);
  }

  return (
    <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <section aria-label="Make a video" className="space-y-6">
        <WhoSaysIt state={state} picked={picked} onPick={setPicked} onMakeOwn={() => setDialog(true)} onNote={setNote}
          onDeleted={(id) => { if (picked?.id === id) setPicked(null); setState((s) => (s ? { ...s, own: s.own.filter((o) => o.id !== id) } : s)); }} />
        <label className="block">
          <span className="font-tape-display text-[22px] font-medium">What they say</span>
          <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={7} maxLength={SCRIPT_MAX} placeholder="Paste a script, a transcript excerpt or a post you wrote." className={`mt-3 ${INPUT}`} data-testid="avatar-script" />
          <span className="mt-1 block text-[13px] text-[#4A4E55]">{scriptLine(script, state.plan)}</span>
        </label>
        <VoiceAndShow voice={voice} setVoice={setVoice} voices={voices} show={show} setShow={setShow} shows={shows} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => { void submit(); }} disabled={!ready} className={BTN_PRIMARY} data-testid="avatar-make-video">
            {making ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Sparkles size={16} aria-hidden />} Make video
          </button>
          {!picked && <span className="text-[13px] text-[#4A4E55]">Pick who says it.</span>}
          {note && <span role="status" className="text-[14px] text-[#4A4E55]">{note}</span>}
        </div>
      </section>
      <VideoList videos={videos} />
      {state.consent && (
        <MakeAvatarDialog open={dialog} onClose={() => setDialog(false)} consent={state.consent} provider={state.provider ?? 'the avatar provider'}
          takes={library.data?.items ?? []} onMade={(a) => setState((s) => (s ? { ...s, own: [a, ...s.own] } : s))} />
      )}
    </div>
  );
}
