'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, FOCUS } from '../ui';
import { createPosts, getCompose, PLATFORM_NAME, SOCIAL_PLATFORMS, type Account, type ComposeDraft, type ComposeSource, type FacebookInput, type InstagramInput, type LinkedinInput, type MetaLimits, type PlatformInfo, type SourceRef, type Target, type TiktokInput, type XInput, type YoutubeInput } from '@/lib/social/socialApi';
import { usePosts, usePublishing, useSchedule } from '@/lib/social/usePublishing';
import { TiktokFields, tiktokStart, YoutubeFields, youtubeStart } from './ComposerFields';
import { FacebookFields, facebookFileProblem, facebookStart, InstagramFields, instagramFileProblem, instagramStart, META_DEFAULTS } from './MetaFields';
import { LinkedinFields, linkedinStart, XFields, xStart } from './LxFields';
import { OtherPlatforms, TargetChecks, targetCheck } from './ComposerChecks';
import { PlatformMark } from './PlatformMark';
import { PostRow } from './PostRow';
import { startDraft, toWhen, WhenPicker, type WhenDraft } from './WhenPicker';
import { AiLabelRow } from './AiLabelRow';
import { SeoHints } from './SeoHints';
import { isSeoPlatform, type PlatformInput } from '@/lib/seo/seo';
import { aiHow } from '@/lib/social/aiLabel';
import { ConnectPrompt } from '../states/Availability';
import { comingSoonLine } from '@/lib/availability';

/**
 * Publish an export or clip: Buffer's and Later's composer (pick accounts at
 * the top, each platform's own fields below with its limits checked as you
 * type, one time for all: now, the queue's next free time, or a picked time
 * in a named zone) with YouTube Studio's required details (Instagram's and
 * Meta Business Suite's own fields in MetaFields.tsx, LinkedIn's and X's in
 * LxFields.tsx), and Descript's
 * publish panel after sending: the dialog turns into the live status of each
 * post (uploading, processing, published with a link, or the reason it
 * failed), which also stays in Publish > Posts. Nothing is sent until
 * Publish is pressed; pressing it twice never posts twice (request key).
 * Platforms this server cannot post to yet are named, not offered.
 */

function newKey(): string {
  try { return crypto.randomUUID(); } catch { return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; }
}

/** Each platform's fields, keyed by account id (one account is on one platform). */
interface Inputs {
  yt: Record<string, YoutubeInput>; tt: Record<string, TiktokInput>; ig: Record<string, InstagramInput>;
  fb: Record<string, FacebookInput>; li: Record<string, LinkedinInput>; xx: Record<string, XInput>;
}
type InputKey = keyof Inputs;
const NO_INPUTS: Inputs = { yt: {}, tt: {}, ig: {}, fb: {}, li: {}, xx: {} };
/** Where each platform's fields live, for the search and reach hints. */
const SEO_KEY: Partial<Record<string, InputKey>> = { youtube: 'yt', tiktok: 'tt', instagram: 'ig', facebook: 'fb', linkedin: 'li', x: 'xx' };

function fieldsOf(id: string, i: Inputs): Record<string, unknown> | undefined {
  const f = i.yt[id] ?? i.tt[id] ?? i.ig[id] ?? i.fb[id] ?? i.li[id] ?? i.xx[id];
  return f ? { ...f } : undefined;
}

/** One account's fields with the AI label asked for (or not); the server locks it on for an AI-made video. */
function withAsk(i: Inputs, id: string, on: boolean): Inputs {
  const out = { ...i };
  for (const k of Object.keys(i) as InputKey[]) {
    const f = i[k][id];
    if (f) out[k] = { ...i[k], [id]: { ...f, aiGenerated: on } } as never;
  }
  return out;
}

function targetOf(id: string, i: Inputs): Target {
  return {
    accountId: id, ...(i.yt[id] ? { youtube: i.yt[id] } : {}), ...(i.tt[id] ? { tiktok: i.tt[id] } : {}), ...(i.ig[id] ? { instagram: i.ig[id] } : {}),
    ...(i.fb[id] ? { facebook: i.fb[id] } : {}), ...(i.li[id] ? { linkedin: i.li[id] } : {}), ...(i.xx[id] ? { x: i.xx[id] } : {}),
  };
}

/** What must change before Publish: YouTube's made-for-kids answer, or a file Instagram/Facebook would refuse. */
function firstProblem(targets: Target[], source: ComposeSource | null, limits: MetaLimits): string {
  if (targets.some((t) => t.youtube && t.youtube.madeForKids === null)) return 'Say whether the video is made for kids. YouTube requires it.';
  if (!source) return '';
  return targets.map((t) => (t.instagram ? instagramFileProblem(source, limits) : t.facebook ? facebookFileProblem(t.facebook.format, source, limits) : '')).find(Boolean) ?? '';
}

function Preview({ source, title }: { source: ComposeSource; title: string }) {
  const tall = source.aspect === '9:16';
  return (
    <div className="space-y-2">
      <div className={`relative mx-auto overflow-hidden rounded-[16px] bg-[#1B1D21] ${tall ? 'aspect-[9/16] w-[180px]' : source.aspect === '1:1' ? 'aspect-square w-full' : 'aspect-video w-full'}`}>
        <span className="absolute inset-x-3 bottom-3 line-clamp-3 text-[14px] font-medium text-white">{title || source.name}</span>
        {source.short && <span className="absolute left-3 top-3 rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-black">Short</span>}
        {source.aiGenerated && <span data-testid="compose-ai-chip" className="absolute right-3 top-3 rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-black">AI-generated</span>}
      </div>
      <p className="text-[13px] text-[#6B6F76]">{source.name}{source.durationSec ? ` · ${Math.floor(source.durationSec / 60)}:${String(Math.round(source.durationSec % 60)).padStart(2, '0')}` : ''} · {(source.sizeBytes / 1048576).toFixed(source.sizeBytes > 1048576 * 100 ? 0 : 1)} MB</p>
      {/* YouTube Studio Checks pattern: a reminder beside the video before posting, never a block (backend utils/musicFilter.ts). */}
      {source.copyright && <p role="note" data-testid="copyright-reminder" className="rounded-[12px] border border-[#E3E5E8] bg-white px-3 py-2 text-[13px] text-[#4A4E55]"><span className="font-medium text-black">Copyright reminder. </span>{source.copyright}</p>}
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
      <p className="text-[15px] text-[#4A4E55]">Cue keeps sending it if you close this. Every post is also in Publish &gt; Posts.</p>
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

/** Cross-post (social-crosspost-drip): one post's words start every platform's caption, each still edited on its own. */
function seeded(d: ComposeDraft, seed?: string): ComposeDraft {
  const t = seed?.trim();
  if (!t) return d;
  return {
    ...d, youtube: { ...d.youtube, description: t }, tiktok: { caption: t }, instagram: { caption: t },
    facebook: { ...d.facebook, description: t }, linkedin: { commentary: t }, x: { text: t.length > 280 ? `${t.slice(0, 277)}…` : t },
  };
}

export function PublishComposer({ source, open, onClose, seed }: { source: SourceRef; open: boolean; onClose: () => void; seed?: string }) {
  const pub = usePublishing();
  const { data, error } = useComposeData(source, open);
  // Twitch, and a YouTube channel connected only for going live, cannot take uploads.
  const usable = useMemo(() => pub.accounts.filter((a) => a.platform !== 'twitch' && (a.can?.publish ?? true) && pub.platforms?.[a.platform]?.setUp), [pub.accounts, pub.platforms]);
  const [picked, setPicked] = useState<string[]>([]);
  const [inputs, setInputs] = useState<Inputs>(NO_INPUTS);
  const { schedule } = useSchedule();
  const [when, setWhen] = useState<WhenDraft>(() => startDraft());
  const [requestKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState(false);
  const blocked = useMemo(() => (data ? picked.some((id) => {
    const a = usable.find((x) => x.id === id);
    return targetCheck(pub.available.find((p) => p.id === a?.platform), data.source, fieldsOf(id, inputs)).errors.length > 0;
  }) : false), [data, picked, usable, pub.available, inputs]);
  const start = <K extends InputKey>(k: K, id: string, v: Inputs[K][string]) => setInputs((i) => (i[k][id] ? i : { ...i, [k]: { ...i[k], [id]: v } }));

  const toggle = (id: string) => {
    const a = usable.find((x) => x.id === id);
    if (!a || !data) return;
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const d = seeded(data.draft, seed);
    if (a.platform === 'youtube') start('yt', id, youtubeStart(d.youtube.title, d.youtube.description, d.youtube.tags, data.source.hasThumbnail, data.source.chapters, data.source.captionChoices));
    if (a.platform === 'tiktok') start('tt', id, tiktokStart(d.tiktok.caption, pub.platforms?.tiktok.audited ?? false));
    if (a.platform === 'instagram') start('ig', id, instagramStart(d));
    if (a.platform === 'facebook') start('fb', id, facebookStart(d));
    if (a.platform === 'linkedin') start('li', id, linkedinStart(d.linkedin.commentary, data.source.name));
    if (a.platform === 'x') start('xx', id, xStart(d.x.text));
  };

  const send = async () => {
    const targets: Target[] = picked.map((id) => targetOf(id, inputs));
    const first = firstProblem(targets, data?.source ?? null, pub.metaLimits ?? META_DEFAULTS);
    if (first) { setProblem(first); return; }
    if (blocked) { setProblem('Fix the lines marked under each account first.'); return; }
    const w = toWhen(when, schedule);
    if (!w.ok) { setProblem(w.error); return; }
    setBusy(true); setProblem('');
    const r = await createPosts(source, targets, w.when, requestKey);
    setBusy(false);
    if (r.ok) setSent(true); else setProblem(r.message);
  };

  const firstYt = picked.map((id) => inputs.yt[id]).find(Boolean);
  const footer = sent
    ? <div className="flex justify-end"><button type="button" onClick={onClose} className={BTN_SECONDARY}>Done</button></div>
    : (
      <div className="flex flex-wrap items-center justify-end gap-3">
        {problem && <p role="alert" className="mr-auto text-[14px] text-[#C42A14]">{problem}</p>}
        <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
        <button type="button" data-testid="publish-send" disabled={!picked.length || busy || !data || blocked} onClick={() => { void send(); }} className={BTN_PRIMARY}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{when.mode === 'queue' ? 'Add to queue' : when.mode === 'at' ? 'Schedule' : 'Publish'}
        </button>
      </div>
    );

  return (
    <Modal open={open} onClose={onClose} title={sent ? 'On its way' : 'Publish'} maxWidth="max-w-4xl" footer={footer}>
      {sent ? <Sent sourceId={source.id} /> : (
        <ComposerBody pub={pub} data={data} error={error} usable={usable} picked={picked} toggle={toggle} inputs={inputs} setInputs={setInputs}
          when={when} setWhen={setWhen} schedule={schedule} previewTitle={firstYt?.title ?? data?.draft.youtube.title ?? ''} />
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
  inputs: Inputs;
  setInputs: (f: (i: Inputs) => Inputs) => void;
  when: WhenDraft;
  setWhen: (w: WhenDraft) => void;
  schedule: ReturnType<typeof useSchedule>['schedule'];
  previewTitle: string;
}

/** Platforms that take posts (Twitch is for going live only). */
const POSTABLE = SOCIAL_PLATFORMS.filter((k) => k !== 'twitch');

function NotReady({ pub }: { pub: BodyProps['pub'] }) {
  const p = pub.platforms;
  const anySetUp = POSTABLE.some((k) => p?.[k].setUp);
  if (!anySetUp) {
    return (
      <div data-testid="publish-not-set-up" className="space-y-1 rounded-[14px] bg-[#F6F7F8] p-4 text-[15px]">
        <p>{comingSoonLine('Publishing', 'You can still download the file and post it yourself.')}</p>
      </div>
    );
  }
  return <div className="rounded-[14px] bg-[#F6F7F8] p-4 text-[15px]"><ConnectPrompt message="Connect an account on one of your platforms first." label="Connect an account" href="/dashboard/settings?s=publishing" /></div>;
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
        <OtherPlatforms available={b.pub.available} />
        {b.picked.map((id) => {
          const a = b.usable.find((x) => x.id === id);
          if (!a) return null;
          const info: PlatformInfo | undefined = b.pub.available.find((p) => p.id === a.platform);
          const checks = targetCheck(info, source, fieldsOf(id, b.inputs));
          const set = <K extends InputKey>(k: K) => (v: Inputs[K][string]) => b.setInputs((i) => ({ ...i, [k]: { ...i[k], [id]: v } }));
          const { yt, tt, ig, fb, li, xx } = b.inputs;
          const limits = b.pub.metaLimits ?? META_DEFAULTS;
          const sk = SEO_KEY[a.platform];
          const seoInput: PlatformInput | undefined = sk ? b.inputs[sk][id] : undefined;
          return (
            <section key={id} aria-label={`${PLATFORM_NAME[a.platform]}: ${a.name}`} className="rounded-[16px] border-[1.5px] border-black p-4">
              <h3 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><PlatformMark platform={a.platform} size={24} />{a.name}</h3>
              {a.platform === 'youtube' && yt[id] && <YoutubeFields value={yt[id]} onChange={set('yt')} audited={b.pub.platforms?.youtube.audited ?? false} categories={b.pub.categories} source={source} chapterText={draft.chapterText} quota={quota} />}
              {a.platform === 'instagram' && ig[id] && <InstagramFields value={ig[id]} onChange={set('ig')} source={source} limits={limits} />}
              {a.platform === 'facebook' && fb[id] && <FacebookFields value={fb[id]} onChange={set('fb')} source={source} limits={limits} />}
              {a.platform === 'linkedin' && li[id] && <LinkedinFields value={li[id]} onChange={set('li')} account={a} orgPosting={b.pub.platforms?.linkedin?.orgPosting ?? false} />}
              {a.platform === 'x' && xx[id] && <XFields value={xx[id]} onChange={set('xx')} account={a} source={source} />}
              {a.platform === 'tiktok' && tt[id] && <TiktokFields value={tt[id]} onChange={set('tt')} audited={b.pub.platforms?.tiktok.audited ?? false} account={a} />}
              {sk && seoInput && isSeoPlatform(a.platform) && (
                <SeoHints platform={a.platform} input={seoInput} source={source} onApply={(v) => b.setInputs((i) => ({ ...i, [sk]: { ...i[sk], [id]: v } }) as Inputs)} />
              )}
              <AiLabelRow how={aiHow(info?.disclosure, fieldsOf(id, b.inputs))} aiMade={Boolean(source.aiGenerated)} asked={fieldsOf(id, b.inputs)?.aiGenerated === true}
                platform={PLATFORM_NAME[a.platform]} onAsk={(on) => b.setInputs((i) => withAsk(i, id, on))} />
              <TargetChecks errors={checks.errors} notes={checks.notes} />
            </section>
          );
        })}
        {b.picked.length > 0 && (
          <div className="space-y-2">
            <WhenPicker value={b.when} onChange={b.setWhen} schedule={b.schedule} platforms={b.picked.map((id) => b.pub.accounts.find((x) => x.id === id)?.platform).filter((p): p is NonNullable<typeof p> => Boolean(p))} />
            {quota && b.picked.some((id) => b.inputs.yt[id]) && <p className="text-[13px] text-[#6B6F76]">About {quota.uploadsLeft} more YouTube upload{quota.uploadsLeft === 1 ? '' : 's'} fit in today&apos;s limit for this server; past it, uploads wait until midnight Pacific time.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
