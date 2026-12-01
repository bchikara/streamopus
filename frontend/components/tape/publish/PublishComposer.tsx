'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';
import { createPosts, getCompose, PLATFORM_NAME, SOCIAL_PLATFORMS, type Account, type ComposeDraft, type ComposeSource, type FacebookInput, type InstagramInput, type MetaLimits, type SourceRef, type Target, type TiktokInput, type LinkedinInput, type XInput, type YoutubeInput } from '@/lib/social/socialApi';
import { usePosts, usePublishing } from '@/lib/social/usePublishing';
import { TiktokFields, tiktokStart, YoutubeFields, youtubeStart } from './ComposerFields';
import { FacebookFields, facebookFileProblem, facebookStart, InstagramFields, instagramFileProblem, instagramStart, META_DEFAULTS } from './MetaFields';
import { LinkedinFields, linkedinStart, XFields, xStart } from './LxFields';
import { PlatformMark } from './PlatformMark';
import { PostRow } from './PostRow';

/**
 * Publish an export or clip: Buffer's and Later's composer (pick accounts at
 * the top, each platform's own fields below, one schedule for all) with
 * YouTube Studio's required details (Instagram's and Meta Business Suite's
 * own fields in MetaFields.tsx), and Descript's publish panel after
 * sending: the dialog turns into the live status of each post (uploading,
 * processing, published with a link, or the reason it failed), which also
 * stays in Library > Posts. Nothing is sent until Publish is pressed.
 */

type When = 'now' | 'later';

function inAnHour(): string {
  const d = new Date(Date.now() + 3600_000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

function Preview({ source, title }: { source: ComposeSource; title: string }) {
  const tall = source.aspect === '9:16';
  return (
    <div className="space-y-2">
      <div className={`relative mx-auto overflow-hidden rounded-[16px] bg-[#1B1D21] ${tall ? 'aspect-[9/16] w-[180px]' : source.aspect === '1:1' ? 'aspect-square w-full' : 'aspect-video w-full'}`}>
        <span className="absolute inset-x-3 bottom-3 line-clamp-3 text-[14px] font-medium text-white">{title || source.name}</span>
        {source.short && <span className="absolute left-3 top-3 rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-black">Short</span>}
      </div>
      <p className="text-[13px] text-[#6B6F76]">{source.name}{source.durationSec ? ` · ${Math.floor(source.durationSec / 60)}:${String(Math.round(source.durationSec % 60)).padStart(2, '0')}` : ''} · {(source.sizeBytes / 1048576).toFixed(source.sizeBytes > 1048576 * 100 ? 0 : 1)} MB</p>
    </div>
  );
}

function AccountPicker({ accounts, picked, onToggle }: { accounts: Account[]; picked: string[]; onToggle: (id: string) => void }) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Publish to">
      {accounts.map((a) => (
        <li key={a.id}>
          <button type="button" aria-pressed={picked.includes(a.id)} disabled={a.status === 'reconnect'} onClick={() => onToggle(a.id)} data-testid="publish-account"
            className={`flex items-center gap-2 rounded-full border-[1.5px] py-1 pl-1 pr-3 text-[14px] font-medium disabled:opacity-50 ${picked.includes(a.id) ? 'border-black bg-black text-white' : 'border-[#C9CDD2] bg-white hover:border-black'} ${FOCUS}`}>
            <PlatformMark platform={a.platform} size={26} />{a.name}{a.status === 'reconnect' ? ' (reconnect in Settings)' : ''}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Sent({ sourceId }: { sourceId: string }) {
  const { posts, reload } = usePosts(sourceId);
  return (
    <div>
      <p className="text-[15px] text-[#4A4E55]">Cue keeps sending it if you close this. Every post is also in Library &gt; Posts.</p>
      <ul className="mt-2 divide-y divide-[#E3E5E8]">{(posts ?? []).slice(0, 8).map((p) => <PostRow key={p.id} post={p} compact onChange={() => { void reload(); }} />)}</ul>
    </div>
  );
}

function useComposeData({ kind, id, aspect }: SourceRef, open: boolean) {
  const [data, setData] = useState<{ source: ComposeSource; draft: ComposeDraft } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void getCompose({ kind, id, aspect }).then((r) => { if (!live) return; if (r.ok) setData(r.value); else setError(r.message); });
    return () => { live = false; };
  }, [open, kind, id, aspect]);
  return { data, error };
}

/** What must change before Publish: YouTube's made-for-kids answer, or a file Instagram/Facebook would refuse. */
function firstProblem(targets: Target[], source: ComposeSource | null, limits: MetaLimits): string {
  if (targets.some((t) => t.youtube && t.youtube.madeForKids === null)) return 'Say whether the video is made for kids. YouTube requires it.';
  if (!source) return '';
  return targets.map((t) => (t.instagram ? instagramFileProblem(source, limits) : t.facebook ? facebookFileProblem(t.facebook.format, source, limits) : '')).find(Boolean) ?? '';
}

export function PublishComposer({ source, open, onClose }: { source: SourceRef; open: boolean; onClose: () => void }) {
  const pub = usePublishing();
  const { data, error } = useComposeData(source, open);
  // Twitch, and a YouTube channel connected only for going live, cannot take uploads.
  const usable = useMemo(() => pub.accounts.filter((a) => a.platform !== 'twitch' && (a.can?.publish ?? true) && pub.platforms?.[a.platform]?.setUp), [pub.accounts, pub.platforms]);
  const [picked, setPicked] = useState<string[]>([]);
  const [yt, setYt] = useState<Record<string, YoutubeInput>>({});
  const [tt, setTt] = useState<Record<string, TiktokInput>>({});
  const [ig, setIg] = useState<Record<string, InstagramInput>>({});
  const [fb, setFb] = useState<Record<string, FacebookInput>>({});
  const [li, setLi] = useState<Record<string, LinkedinInput>>({});
  const [xx, setXx] = useState<Record<string, XInput>>({});
  const [when, setWhen] = useState<When>('now');
  const [at, setAt] = useState(inAnHour);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState(false);

  const toggle = (id: string) => {
    const a = usable.find((x) => x.id === id);
    if (!a || !data) return;
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const d = data.draft;
    if (a.platform === 'youtube' && !yt[id]) setYt((m) => ({ ...m, [id]: youtubeStart(d.youtube.title, d.youtube.description, d.youtube.tags, data.source.hasThumbnail, data.source.chapters) }));
    if (a.platform === 'tiktok' && !tt[id]) setTt((m) => ({ ...m, [id]: tiktokStart(d.tiktok.caption, pub.platforms?.tiktok.audited ?? false) }));
    if (a.platform === 'instagram' && !ig[id]) setIg((m) => ({ ...m, [id]: instagramStart(d) }));
    if (a.platform === 'facebook' && !fb[id]) setFb((m) => ({ ...m, [id]: facebookStart(d) }));
    if (a.platform === 'linkedin' && !li[id]) setLi((m) => ({ ...m, [id]: linkedinStart(d.linkedin?.commentary ?? '', data.source.name) }));
    if (a.platform === 'x' && !xx[id]) setXx((m) => ({ ...m, [id]: xStart(d.x?.text ?? '') }));
  };

  const send = async () => {
    const targets: Target[] = picked.map((id) => ({
      accountId: id, ...(yt[id] ? { youtube: yt[id] } : {}), ...(tt[id] ? { tiktok: tt[id] } : {}), ...(ig[id] ? { instagram: ig[id] } : {}), ...(fb[id] ? { facebook: fb[id] } : {}), ...(li[id] ? { linkedin: li[id] } : {}), ...(xx[id] ? { x: xx[id] } : {}),
    }));
    const blocked = firstProblem(targets, data?.source ?? null, pub.metaLimits ?? META_DEFAULTS);
    if (blocked) { setProblem(blocked); return; }
    setBusy(true); setProblem('');
    const r = await createPosts(source, targets, when === 'later' ? new Date(at).toISOString() : null);
    setBusy(false);
    if (r.ok) setSent(true); else setProblem(r.message);
  };

  const firstYt = picked.map((id) => yt[id]).find(Boolean);
  const footer = sent
    ? <div className="flex justify-end"><button type="button" onClick={onClose} className={BTN_SECONDARY}>Done</button></div>
    : (
      <div className="flex flex-wrap items-center justify-end gap-3">
        {problem && <p role="alert" className="mr-auto text-[14px] text-[#C42A14]">{problem}</p>}
        <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
        <button type="button" data-testid="publish-send" disabled={!picked.length || busy || !data} onClick={() => { void send(); }} className={BTN_PRIMARY}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{when === 'later' ? 'Schedule' : 'Publish'}
        </button>
      </div>
    );

  return (
    <Modal open={open} onClose={onClose} title={sent ? 'On its way' : 'Publish'} maxWidth="max-w-4xl" footer={footer}>
      {sent ? <Sent sourceId={source.id} /> : (
        <ComposerBody pub={pub} data={data} error={error} usable={usable} picked={picked} toggle={toggle} yt={yt} setYt={setYt} tt={tt} setTt={setTt} ig={ig} setIg={setIg} fb={fb} setFb={setFb} li={li} setLi={setLi} xx={xx} setXx={setXx}
          when={when} setWhen={setWhen} at={at} setAt={setAt} previewTitle={firstYt?.title ?? data?.draft.youtube.title ?? ''} />
      )}
    </Modal>
  );
}

interface BodyProps {
  pub: ReturnType<typeof usePublishing>;
  data: { source: ComposeSource; draft: ComposeDraft } | null;
  error: string;
  usable: Account[];
  picked: string[];
  toggle: (id: string) => void;
  yt: Record<string, YoutubeInput>;
  setYt: (f: (m: Record<string, YoutubeInput>) => Record<string, YoutubeInput>) => void;
  tt: Record<string, TiktokInput>;
  setTt: (f: (m: Record<string, TiktokInput>) => Record<string, TiktokInput>) => void;
  ig: Record<string, InstagramInput>;
  setIg: (f: (m: Record<string, InstagramInput>) => Record<string, InstagramInput>) => void;
  fb: Record<string, FacebookInput>;
  setFb: (f: (m: Record<string, FacebookInput>) => Record<string, FacebookInput>) => void;
  li: Record<string, LinkedinInput>;
  setLi: (f: (m: Record<string, LinkedinInput>) => Record<string, LinkedinInput>) => void;
  xx: Record<string, XInput>;
  setXx: (f: (m: Record<string, XInput>) => Record<string, XInput>) => void;
  when: When;
  setWhen: (w: When) => void;
  at: string;
  setAt: (v: string) => void;
  previewTitle: string;
}

function NotReady({ pub }: { pub: BodyProps['pub'] }) {
  const p = pub.platforms;
  const anySetUp = SOCIAL_PLATFORMS.some((k) => p?.[k].setUp);
  if (!anySetUp) {
    return (
      <div data-testid="publish-not-set-up" className="space-y-1 rounded-[14px] bg-[#F6F7F8] p-4 text-[15px]">
        {SOCIAL_PLATFORMS.map((k) => <p key={k}>{p?.[k].message || `Publishing to ${PLATFORM_NAME[k]} is not set up on this server yet.`}</p>)}
        <p className="text-[#4A4E55]">You can still download the file and post it yourself.</p>
      </div>
    );
  }
  return <p className="rounded-[14px] bg-[#F6F7F8] p-4 text-[15px]">Connect a YouTube channel, TikTok, Instagram, Facebook Page, LinkedIn or X account first in <Link href="/dashboard/settings?s=connected" className={`font-medium underline ${FOCUS}`}>Settings &gt; Connected accounts</Link>.</p>;
}

function ComposerBody(b: BodyProps) {
  if (b.error) return <p role="alert" className="text-[15px] text-[#C42A14]">{b.error}</p>;
  if (!b.data || !b.pub.loaded) return <p className="flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" aria-hidden /> Getting it ready</p>;
  const { source, draft } = b.data;
  const quota = b.pub.platforms?.youtube.quota;
  return (
    <div className="grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
      <Preview source={source} title={b.previewTitle} />
      <div className="min-w-0 space-y-5">
        {b.usable.length ? <AccountPicker accounts={b.usable} picked={b.picked} onToggle={b.toggle} /> : <NotReady pub={b.pub} />}
        {b.picked.map((id) => {
          const a = b.usable.find((x) => x.id === id);
          if (!a) return null;
          return (
            <section key={id} aria-label={`${PLATFORM_NAME[a.platform]}: ${a.name}`} className="rounded-[16px] border-[1.5px] border-black p-4">
              <h3 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><PlatformMark platform={a.platform} size={24} />{a.name}</h3>
              {a.platform === 'youtube' && b.yt[id] && <YoutubeFields value={b.yt[id]} onChange={(v) => b.setYt((m) => ({ ...m, [id]: v }))} audited={b.pub.platforms?.youtube.audited ?? false} categories={b.pub.categories} source={source} chapterText={draft.chapterText} />}
              {a.platform === 'instagram' && b.ig[id] && <InstagramFields value={b.ig[id]} onChange={(v) => b.setIg((m) => ({ ...m, [id]: v }))} source={source} limits={b.pub.metaLimits ?? META_DEFAULTS} />}
              {a.platform === 'facebook' && b.fb[id] && <FacebookFields value={b.fb[id]} onChange={(v) => b.setFb((m) => ({ ...m, [id]: v }))} source={source} limits={b.pub.metaLimits ?? META_DEFAULTS} />}
              {a.platform === 'linkedin' && b.li[id] && <LinkedinFields value={b.li[id]} onChange={(v) => b.setLi((m) => ({ ...m, [id]: v }))} account={a} orgPosting={b.pub.platforms?.linkedin?.orgPosting ?? false} />}
              {a.platform === 'x' && b.xx[id] && <XFields value={b.xx[id]} onChange={(v) => b.setXx((m) => ({ ...m, [id]: v }))} account={a} source={source} />}
              {a.platform === 'tiktok' && b.tt[id] && <TiktokFields value={b.tt[id]} onChange={(v) => b.setTt((m) => ({ ...m, [id]: v }))} audited={b.pub.platforms?.tiktok.audited ?? false} account={a} />}
            </section>
          );
        })}
        {b.picked.length > 0 && (
          <div className="space-y-2">
            <div role="radiogroup" aria-label="When" className={`inline-flex ${SEGMENTED}`}>
              <button type="button" role="radio" aria-checked={b.when === 'now'} onClick={() => b.setWhen('now')} className={SEGMENT}>Now</button>
              <button type="button" role="radio" aria-checked={b.when === 'later'} onClick={() => b.setWhen('later')} className={SEGMENT}>Later</button>
            </div>
            {b.when === 'later' && <input type="datetime-local" aria-label="Publish time" value={b.at} onChange={(e) => b.setAt(e.target.value)} className={`max-w-[260px] ${INPUT}`} />}
            {quota && b.picked.some((id) => b.yt[id]) && <p className="text-[13px] text-[#6B6F76]">About {quota.uploadsLeft} more YouTube upload{quota.uploadsLeft === 1 ? '' : 's'} fit in today&apos;s limit for this server; past it, uploads wait until midnight Pacific time.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
