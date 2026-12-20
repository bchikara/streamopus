'use client';

import { useState } from 'react';
import { FileText, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { NotSetUp } from '../../states/NotSetUp';
import { BTN_PRIMARY_SM, BTN_SECONDARY, SEGMENT, SEGMENTED } from '../../ui';
import { DraftEditor, SMALL } from './DraftEditor';
import { EpisodePush, Versions } from './DraftExtras';
import { useRepurpose, type RepurposeState } from './repurposeData';
import { KINDS, sourceLine, type RepurposeKind } from './repurposeText';
import { MakeAll } from './MakeAll';

/**
 * "Write from this take": show notes, a blog post, a newsletter, an X thread
 * and a LinkedIn post made from the transcript, under the take's transcript.
 *
 * Pattern from Castmagic (one recording, one tab per written asset, each with
 * its own copy and download) and Descript's show notes (written in place,
 * editable, never auto-run because AI costs money). Without an AI key the
 * card says so in the shared calm grey line and offers what Cue can do
 * alone: a starter built from the transcript, chapters and the links said
 * out loud, clearly labelled as not AI. Writing again keeps the old text in
 * Earlier versions, so nothing the owner wrote is lost.
 *
 * Make all (blog, newsletter, quote cards in one go) and Download pack (one
 * ZIP) sit above the tabs (MakeAll.tsx).
 */

type Actions = ReturnType<typeof useRepurpose>;

function WriteButtons({ kind, s, a, again }: { kind: RepurposeKind; s: RepurposeState; a: Actions; again: boolean }) {
  const busy = s.busy === kind;
  const spin = busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null;
  if (again) {
    return (
      <span className="flex flex-wrap gap-2">
        {s.available && <button type="button" disabled={busy} onClick={() => void a.generate(kind, 'ai')} className={SMALL}>{spin ?? <RotateCcw size={13} aria-hidden />} Write again with AI</button>}
        <button type="button" disabled={busy} onClick={() => void a.generate(kind, 'starter')} className={SMALL}>{s.available ? null : spin ?? <RotateCcw size={13} aria-hidden />} New starter</button>
      </span>
    );
  }
  return (
    <span className="mt-3 flex flex-wrap gap-2">
      {s.available && <button type="button" disabled={busy} onClick={() => void a.generate(kind, 'ai')} className={BTN_PRIMARY_SM}>{spin ?? <Sparkles size={14} aria-hidden />} {busy ? 'Writing…' : 'Write with AI'}</button>}
      <button type="button" disabled={busy} onClick={() => void a.generate(kind, 'starter')} className={s.available ? BTN_SECONDARY : BTN_PRIMARY_SM}>
        {!s.available && spin} {s.available ? 'Starter without AI' : busy ? 'Building…' : 'Build a starter'}
      </button>
    </span>
  );
}

function KindPanel({ kind, takeName, s, a }: { kind: RepurposeKind; takeName: string; s: RepurposeState; a: Actions }) {
  const meta = KINDS.find((k) => k.id === kind) ?? KINDS[0];
  const d = s.drafts[kind];
  const ask = s.askReplace?.kind === kind ? s.askReplace : null;
  if (!d) {
    return (
      <div className="mt-3">
        <p className="text-[14px] text-[#4A4E55]">{s.available ? `Cue writes ${meta.what} from what was said.` : `Cue builds ${meta.what} from the transcript, ready for you to finish.`}</p>
        <WriteButtons kind={kind} s={s} a={a} again={false} />
      </div>
    );
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p data-testid="draft-source" className="text-[13px] text-[#6B6F76]">{sourceLine(d.source, d.edited)}</p>
        {!ask && <WriteButtons kind={kind} s={s} a={a} again />}
      </div>
      {ask && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#4A4E55]" role="group" aria-label="Write again">
          You changed this draft. Your text moves to Earlier versions.
          <button type="button" onClick={() => void a.generate(kind, ask.mode, true)} className={SMALL}>Write again</button>
          <button type="button" onClick={a.cancelReplace} className={SMALL}>Keep mine</button>
        </p>
      )}
      <DraftEditor kind={kind} label={meta.label} takeName={takeName} body={d.body} onSave={(body) => void a.save(kind, body)} />
      {d.transcriptMode === 'summarised' && <p className="mt-1 text-[12px] text-[#6B6F76]">A long take: written from a summary of each part of the transcript.</p>}
      <Versions draft={d} onRestore={(i) => void a.restore(kind, i)} />
      {kind === 'show-notes' && <EpisodePush draft={d} episodes={s.episodes} pushing={s.pushing} onPush={(id) => void a.pushToEpisode(id)} />}
    </div>
  );
}

export function TakeRepurpose({ takeId, takeName, transcriptStatus }: { takeId: string; takeName: string; transcriptStatus: string }) {
  const actions = useRepurpose(takeId);
  const { s } = actions;
  const [kind, setKind] = useState<RepurposeKind>('show-notes');
  if (!s.loaded) return null;
  const ready = transcriptStatus === 'ready' || transcriptStatus === 'completed';
  const any = Object.keys(s.drafts).length > 0;
  return (
    <section aria-label="Show notes and posts" data-testid="take-repurpose" className="mt-8 rounded-[20px] bg-[#F6F7F8] p-4 sm:p-5">
      <h3 className="flex items-center gap-1.5 text-[15px] font-semibold"><FileText size={15} aria-hidden /> Show notes, blog, newsletter and posts</h3>
      {!s.available && (
        <NotSetUp testId="repurpose-unavailable" className="mt-2 text-[14px] text-[#4A4E55]" what="AI writing" fallback="Cue can still build a starter from the transcript, chapters and the links mentioned." />
      )}
      {!ready && !any ? (
        <p className="mt-2 text-[14px] text-[#4A4E55]">Once the transcript is ready, Cue can write show notes, a blog post, a newsletter and posts from it.</p>
      ) : (
        <>
          <MakeAll takeId={takeId} takeName={takeName} s={s} onDraft={actions.put} />
          <div role="radiogroup" aria-label="What to write" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} className={`mt-3 w-fit max-w-full flex-wrap ${SEGMENTED}`}>
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} tabIndex={kind === k.id ? 0 : -1} onClick={() => setKind(k.id)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{k.label}</button>
            ))}
          </div>
          <KindPanel key={kind} kind={kind} takeName={takeName} s={s} a={actions} />
        </>
      )}
      {s.error && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{s.error}</p>}
      <p role="status" className="mt-2 min-h-[18px] text-[12px] text-[#6B6F76]">{s.busy ? 'Writing…' : s.saved ? 'Saved' : ''}</p>
    </section>
  );
}
