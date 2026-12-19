'use client';

import { VersionHistory } from '../versions/VersionHistory';
import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui';
import { editPost, getCompose, PLATFORM_NAME, type ComposeDraft, type ComposeSource, type FacebookInput, type InstagramInput, type LinkedinInput, type Post, type TiktokInput, type XInput, type YoutubeInput } from '@/lib/social/socialApi';
import { usePublishing, useSchedule } from '@/lib/social/usePublishing';
import { browserZone } from '@/lib/social/zoned';
import { TiktokFields, YoutubeFields } from './ComposerFields';
import { FacebookFields, facebookFileProblem, InstagramFields, instagramFileProblem, META_DEFAULTS } from './MetaFields';
import { LinkedinFields, XFields } from './LxFields';
import { TargetChecks, targetCheck } from './ComposerChecks';
import { startDraft, toWhen, WhenPicker, type WhenDraft } from './WhenPicker';
import { AiLabelRow } from './AiLabelRow';
import { aiHow } from '@/lib/social/aiLabel';

/**
 * Edit or move one waiting post (Buffer's and Hootsuite's "Edit post" from
 * the queue or calendar): the same fields as the composer, checked live,
 * and its time, which starts at the post's own time so saving the words
 * alone never moves it. A failed post keeps its time; Try again sends it.
 */

function useSourceFacts(post: Post, open: boolean): { data: { source: ComposeSource; draft: ComposeDraft } | null; error: string } {
  const [state, setState] = useState<{ data: { source: ComposeSource; draft: ComposeDraft } | null; error: string }>({ data: null, error: '' });
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void getCompose({ kind: post.source.kind, id: post.source.id }).then((r) => { if (live) setState(r.ok ? { data: r.value, error: '' } : { data: null, error: r.message }); });
    return () => { live = false; };
  }, [open, post.source.kind, post.source.id]);
  return state;
}

export function EditPostDialog({ post, open, onClose, onSaved }: { post: Post; open: boolean; onClose: () => void; onSaved: () => void }) {
  const pub = usePublishing();
  const { schedule } = useSchedule();
  const { data, error } = useSourceFacts(post, open);
  const [fields, setFields] = useState<Record<string, unknown>>(() => ({ ...(post.fields ?? {}) }));
  const [when, setWhen] = useState<WhenDraft>(() => startDraft('at', post.scheduledAt ? new Date(post.scheduledAt).getTime() : undefined, browserZone()));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const failed = post.status === 'failed';
  const account = pub.accounts.find((a) => a.id === post.accountId);
  const info = pub.available.find((p) => p.id === post.platform);
  const limits = pub.metaLimits ?? META_DEFAULTS;
  const checks = useMemo(() => {
    if (!data) return { errors: [], notes: [] };
    const c = targetCheck(info, data.source, fields);
    const meta = post.platform === 'instagram' ? instagramFileProblem(data.source, limits)
      : post.platform === 'facebook' ? facebookFileProblem((fields as unknown as FacebookInput).format, data.source, limits) : '';
    return meta ? { errors: [...c.errors, meta], notes: c.notes } : c;
  }, [data, info, fields, post.platform, limits]);
  const needsAccount = post.platform === 'tiktok' || post.platform === 'linkedin' || post.platform === 'x';

  const save = async () => {
    const w = failed ? null : toWhen(when, schedule);
    if (w && !w.ok) { setProblem(w.error); return; }
    setBusy(true); setProblem('');
    const r = await editPost(post.id, { fields, ...(w?.ok ? { when: w.when } : {}) });
    setBusy(false);
    if (r.ok) { onSaved(); onClose(); } else setProblem(r.message);
  };

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {problem && <p role="alert" className="mr-auto text-[14px] text-[#C42A14]">{problem}</p>}
      <button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button>
      <button type="button" disabled={busy || !data || checks.errors.length > 0} onClick={() => { void save(); }} className={BTN_PRIMARY} data-testid="edit-post-save">
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}Save
      </button>
    </div>
  );

  const body = () => {
    if (error) return <p role="alert" className="text-[15px] text-[#C42A14]">{error}</p>;
    if (!data || !pub.loaded) return <p className="flex items-center gap-2 text-[15px] text-[#4A4E55]"><Loader2 size={16} className="animate-spin" aria-hidden /> Getting it ready</p>;
    return (
      <div className="space-y-5">
        <p className="text-[14px] text-[#4A4E55]">{post.accountName} · from {post.source.name}</p>
        {post.platform === 'youtube' && <YoutubeFields value={fields as unknown as YoutubeInput} onChange={(v) => setFields({ ...v })} audited={pub.platforms?.youtube.audited ?? false} categories={pub.categories} source={data.source} chapterText={data.draft.chapterText} />}
        {post.platform === 'tiktok' && account && <TiktokFields value={fields as unknown as TiktokInput} onChange={(v) => setFields({ ...v })} audited={pub.platforms?.tiktok.audited ?? false} account={account} />}
        {post.platform === 'instagram' && <InstagramFields value={fields as unknown as InstagramInput} onChange={(v) => setFields({ ...v })} source={data.source} limits={limits} />}
        {post.platform === 'facebook' && <FacebookFields value={fields as unknown as FacebookInput} onChange={(v) => setFields({ ...v })} source={data.source} limits={limits} />}
        {post.platform === 'linkedin' && account && <LinkedinFields value={fields as unknown as LinkedinInput} onChange={(v) => setFields({ ...v })} account={account} orgPosting={pub.platforms?.linkedin?.orgPosting ?? false} />}
        {post.platform === 'x' && account && <XFields value={fields as unknown as XInput} onChange={(v) => setFields({ ...v })} account={account} source={data.source} />}
        <AiLabelRow how={aiHow(pub.available.find((p) => p.id === post.platform)?.disclosure, fields)} aiMade={Boolean(data.source.aiGenerated)} asked={fields.aiGenerated === true}
          platform={PLATFORM_NAME[post.platform]} onAsk={(on) => setFields({ ...fields, aiGenerated: on })} />
        {needsAccount && !account && <p className="text-[14px] text-[#4A4E55]">The account was disconnected, so the post cannot be changed. Cancel it and post again.</p>}
        <TargetChecks errors={checks.errors} notes={checks.notes} />
        {failed ? <p className="text-[14px] text-[#4A4E55]">Save the changes, then press Try again to send it.</p> : <WhenPicker value={when} onChange={setWhen} schedule={schedule} label="New time" platforms={[post.platform]} />}
        {/* Earlier words and times of this post (collab-versions); a restore closes the dialog so the list shows the result. */}
        <details data-testid="post-history" className="rounded-[16px] border-[1.5px] border-[#E3E5E8] p-3">
          <summary className="cursor-pointer text-[14px] font-medium">Earlier versions of this post</summary>
          <div className="mt-3"><VersionHistory kind="post" id={post.id} onRestored={() => { onSaved(); onClose(); }} /></div>
        </details>
      </div>
    );
  };

  return <Modal open={open} onClose={onClose} title="Edit post" maxWidth="max-w-3xl" footer={footer}>{body()}</Modal>;
}
