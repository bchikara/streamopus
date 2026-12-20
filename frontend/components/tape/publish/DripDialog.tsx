'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_PRIMARY, BTN_SECONDARY, CHECKBOX, FOCUS } from '../ui';
import { listSources, PLATFORM_NAME, type SourceItem } from '@/lib/social/socialApi';
import { usePublishing } from '@/lib/social/usePublishing';
import { formatInZone } from '@/lib/social/zoned';
import { createDrip, planDrip, type DripAsk, type DripPlan, type DripPlatform, type PlanItem } from '@/lib/social/dripApi';
import { PlatformMark } from './PlatformMark';
import { preselected } from '@/lib/clips/keepMany';

/**
 * Drip clips over days (tracker social-crosspost-drip). Pattern from
 * Buffer's queue and Typefully's auto-schedule: pick the clips and the
 * accounts, say over how long, and Cue spreads them into the workspace's
 * own posting times. Approve first: Plan shows every time and every
 * platform's caption and posts nothing; only "Schedule drip" makes posts,
 * which then sit in Posts like any other and can be moved or cancelled
 * together. Each platform's daily cap (TikTok, Instagram) is respected
 * by the server's plan.
 */

const FIELD = 'w-full rounded-[12px] border border-[#C9CDD2] bg-white px-3 py-2 text-[14px] outline-none focus:border-black';
const DAYS = [3, 7, 14, 30];

function newKey(): string {
  try { return crypto.randomUUID(); } catch { return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; }
}

function Pick({ clips, picked, toggle }: { clips: SourceItem[]; picked: string[]; toggle: (id: string) => void }) {
  if (!clips.length) return <p className="text-[14px] text-[#4A4E55]">No clips with a file yet. Make clip files in the Library first.</p>;
  return (
    <ul className="max-h-[220px] space-y-1 overflow-y-auto" aria-label="Clips">
      {clips.map((c) => (
        <li key={c.id}>
          <label className="flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-[14px] hover:bg-[#F6F7F8]">
            <input type="checkbox" className={CHECKBOX} checked={picked.includes(c.id)} onChange={() => toggle(c.id)} data-testid="drip-clip" />
            <span className="truncate">{c.name}</span><span className="ml-auto shrink-0 text-[12px] text-[#6B6F76]">{c.showName}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function Review({ plan, items, setItems }: { plan: DripPlan; items: PlanItem[]; setItems: (i: PlanItem[]) => void }) {
  const platformsUsed = [...new Set(plan.accounts.map((a) => a.platform))];
  const setCaption = (k: number, p: DripPlatform, v: string) => setItems(items.map((it, n) => (n === k ? { ...it, captions: { ...it.captions, [p]: v } } : it)));
  return (
    <ol className="max-h-[360px] space-y-3 overflow-y-auto" data-testid="drip-plan">
      {items.map((it, k) => (
        <li key={it.clipId} className="rounded-[14px] border border-[#E3E5E8] p-3">
          <p className="text-[14px] font-medium">{it.name}</p>
          <p className="text-[13px] text-[#4A4E55]" data-testid="drip-plan-time">{formatInZone(Date.parse(it.at), plan.timeZone)}</p>
          {platformsUsed.map((p) => (
            <label key={p} className="mt-2 flex items-start gap-2 text-[13px] text-[#6B6F76]">
              <PlatformMark platform={p} size={20} />
              <span className="sr-only">{PLATFORM_NAME[p]} caption</span>
              <textarea rows={2} value={it.captions[p] ?? ''} onChange={(e) => setCaption(k, p, e.target.value)} className={FIELD} aria-label={`${PLATFORM_NAME[p]} caption for ${it.name}`} />
            </label>
          ))}
        </li>
      ))}
    </ol>
  );
}

/**
 * `preselect`: clips kept a moment ago on a session's Moments (library/MomentBulk), ticked and listed first so the
 * user does not tick them again (tracker ux-bulk-quick-wins).
 */
export function DripDialog({ open, onClose, onDone, preselect }: { open: boolean; onClose: () => void; onDone: () => void; preselect?: string[] }) {
  const pub = usePublishing();
  const accounts = useMemo(() => pub.accounts.filter((a) => a.platform !== 'twitch' && (a.can?.publish ?? true) && pub.platforms?.[a.platform]?.setUp), [pub.accounts, pub.platforms]);
  const [clips, setClips] = useState<SourceItem[] | null>(null);
  const [ask, setAsk] = useState<DripAsk>({ clips: [], accountIds: [], days: 7, perDay: 1 });
  const [plan, setPlan] = useState<DripPlan | null>(null);
  const [items, setItems] = useState<PlanItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [key] = useState(newKey);
  useEffect(() => {
    void listSources().then((r) => {
      const p = preselected(r.ok ? r.value.filter((s) => s.kind === 'clip') : [], preselect ?? []);
      setClips(p.list);
      if (p.picked.length) setAsk((x) => ({ ...x, clips: p.picked }));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the carried set is read once, when the dialog opens
  }, []);
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const doPlan = async () => {
    setBusy(true); setProblem('');
    const r = await planDrip(ask);
    setBusy(false);
    if (r.ok) { setPlan(r.value); setItems(r.value.items); } else setProblem(r.message);
  };
  const schedule = async () => {
    setBusy(true); setProblem('');
    const r = await createDrip(ask, items, key);
    setBusy(false);
    if (r.ok) { onDone(); onClose(); } else setProblem(r.message);
  };
  const footer = plan
    ? <><button type="button" onClick={() => setPlan(null)} className={BTN_SECONDARY}>Back</button><button type="button" disabled={busy} onClick={() => { void schedule(); }} className={BTN_PRIMARY} data-testid="drip-schedule">{busy && <Loader2 size={15} className="animate-spin" />} Schedule drip</button></>
    : <button type="button" disabled={busy || !ask.clips.length || !ask.accountIds.length} onClick={() => { void doPlan(); }} className={BTN_PRIMARY} data-testid="drip-plan-button">{busy && <Loader2 size={15} className="animate-spin" />} Plan the drip</button>;
  return (
    <Modal open={open} onClose={onClose} title="Drip clips" description="Spread clips into your posting times over the coming days. Nothing posts until you schedule it." footer={footer} maxWidth="max-w-2xl">
      {plan ? <Review plan={plan} items={items} setItems={setItems} /> : (
        <div className="space-y-4">
          {preselect?.length ? <p className="text-[14px] text-[#4A4E55]" data-testid="drip-carried">{ask.clips.length} kept clip{ask.clips.length === 1 ? '' : 's'} ticked. Pick the accounts.</p> : null}
          {clips === null ? <p className="text-[14px] text-[#4A4E55]">Loading clips…</p> : <Pick clips={clips} picked={ask.clips} toggle={(id) => setAsk({ ...ask, clips: flip(ask.clips, id) })} />}
          <fieldset className="flex flex-wrap gap-2"><legend className="mb-1 text-[13px] text-[#6B6F76]">Post to</legend>
            {accounts.map((a) => (
              <label key={a.id} className={`flex items-center gap-2 rounded-full border-[1.5px] px-3 py-1.5 text-[14px] ${ask.accountIds.includes(a.id) ? 'border-black bg-black text-white' : 'border-[#C9CDD2]'} ${FOCUS}`}>
                <input type="checkbox" className="sr-only" checked={ask.accountIds.includes(a.id)} onChange={() => setAsk({ ...ask, accountIds: flip(ask.accountIds, a.id) })} data-testid="drip-account" />
                <PlatformMark platform={a.platform} size={20} />{a.name}
              </label>
            ))}
            {!accounts.length && <p className="text-[14px] text-[#4A4E55]">Connect an account in Settings &gt; Publishing accounts first.</p>}
          </fieldset>
          <div className="flex flex-wrap gap-4 text-[13px] text-[#6B6F76]">
            <label>Over<select value={ask.days} onChange={(e) => setAsk({ ...ask, days: Number(e.target.value) })} className={`${FIELD} ml-2 !w-auto`} aria-label="Over how many days">{DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
            <label>Per account per day<select value={ask.perDay} onChange={(e) => setAsk({ ...ask, perDay: Number(e.target.value) })} className={`${FIELD} ml-2 !w-auto`}>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="mt-3 rounded-[12px] bg-[#FFF1EE] px-3 py-2 text-[14px] text-[#C42A14]">{problem}</p>}
    </Modal>
  );
}
