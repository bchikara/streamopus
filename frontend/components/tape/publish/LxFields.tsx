'use client';

import { INPUT } from '../ui';
import { Count, Seg } from './ComposerFields';
import type { Account, ComposeSource, LinkedinInput, XInput } from '@/lib/social/socialApi';
import { LINKEDIN_TEXT_LIMIT, X_MAX_SEC, X_TEXT_LIMIT, xLength } from '@/lib/social/xText';

/**
 * LinkedIn's and X's own fields, as their share boxes ask for them:
 * LinkedIn's "Start a post" (one text box, and who it is posted as: you or
 * a Company Page you manage, LinkedIn's own identity switcher) and X's
 * composer (one text box with X's weighted counter, links counted as 23).
 * A video X will not take (over 140 seconds) is said up front, not after
 * sending.
 */

const LABEL = 'block text-[14px] font-medium';
const HINT = 'mt-1 text-[13px] text-[#6B6F76]';

export const linkedinStart = (commentary: string, title: string): LinkedinInput => ({ commentary, title, author: 'member' });
export const xStart = (text: string): XInput => ({ text, thread: [] });

export function LinkedinFields({ value, onChange, account, orgPosting }: { value: LinkedinInput; onChange: (v: LinkedinInput) => void; account: Account; orgPosting: boolean }) {
  const set = (patch: Partial<LinkedinInput>) => onChange({ ...value, ...patch });
  const pages = orgPosting ? account.organizations ?? [] : [];
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Post text</span><Count n={value.commentary.length} max={LINKEDIN_TEXT_LIMIT} /></span>
        <textarea value={value.commentary} rows={5} onChange={(e) => set({ commentary: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="li-commentary" />
        <span className={HINT}>Hashtags like #podcast stay hashtags on LinkedIn.</span>
      </label>
      {pages.length > 0 && (
        <div>
          <p className={LABEL}>Post as</p>
          <div className="mt-1.5"><Seg label="Post as" value={value.author} onChange={(v) => set({ author: v })} options={[{ v: 'member', text: account.name }, ...pages.map((p) => ({ v: p.urn, text: p.name }))]} /></div>
        </div>
      )}
    </div>
  );
}

export function XFields({ value, onChange, account, source }: { value: XInput; onChange: (v: XInput) => void; account: Account; source: ComposeSource }) {
  const limit = account.textLimit ?? X_TEXT_LIMIT;
  const tooLong = (source.durationSec ?? 0) > X_MAX_SEC;
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="flex items-center justify-between"><span className={LABEL}>Post text</span><Count n={xLength(value.text)} max={limit} /></span>
        <textarea value={value.text} rows={3} onChange={(e) => onChange({ ...value, text: e.target.value })} className={`mt-1.5 ${INPUT}`} data-testid="x-text" />
        <span className={HINT}>Links count as 23 characters.</span>
      </label>
      {tooLong && <p role="alert" className="text-[14px] text-[#C42A14]">X takes videos up to {X_MAX_SEC} seconds. Publish a shorter clip to X instead.</p>}
    </div>
  );
}
