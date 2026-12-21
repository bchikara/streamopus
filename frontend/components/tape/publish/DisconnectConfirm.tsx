'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { BTN_DANGER_SM, BTN_SECONDARY } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { disconnectImpact, isSocialPlatform, PLATFORM_NAME, type Account } from '@/lib/social/socialApi';
import { disconnectLines } from '@/lib/social/disconnectWords';

/**
 * The disconnect confirm, in place under the account row. Disconnecting
 * cannot be undone (the platform forgets Cue's access), so unlike a delete it
 * has no Trash and no Undo; instead it names what stops working before the
 * person decides, the way Stripe's and GitHub's destructive confirms list
 * what goes with them. Keep is the focused, safe answer.
 */
export function DisconnectConfirm({ a, busy, onYes, onNo }: { a: Account; busy: boolean; onYes: () => void; onNo: () => void }) {
  const [lines, setLines] = useState<string[] | null>(null);
  const box = useFocusScope(true, onNo, { trap: false, restore: false });
  const name = isSocialPlatform(a.platform) ? PLATFORM_NAME[a.platform] : a.platform;
  useEffect(() => {
    let live = true;
    void disconnectImpact(a.id).then((r) => {
      if (!live) return;
      setLines(r.ok ? disconnectLines(r.value, name) : ['Scheduled posts to it are cancelled, and anything Cue does with it stops.']);
    });
    return () => { live = false; };
  }, [a.id, name]);
  return (
    <div ref={box} role="alertdialog" aria-label={`Disconnect ${a.name}`} aria-describedby={`disconnect-what-${a.id}`} data-testid="disconnect-confirm"
      className="basis-full rounded-[16px] border-[1.5px] border-black bg-white p-4">
      <p className="text-[15px] font-semibold">Disconnect {a.name}? This cannot be undone.</p>
      <div id={`disconnect-what-${a.id}`} className="mt-1 text-[14px] text-[#4A4E55]">
        {lines === null
          ? <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden /> Checking what stops working</p>
          : <ul className="list-disc space-y-0.5 pl-5">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={onYes} disabled={busy} className={BTN_DANGER_SM}>{busy && <Loader2 size={14} className="animate-spin" aria-hidden />}Disconnect</button>
        <button type="button" data-autofocus onClick={onNo} disabled={busy} className={BTN_SECONDARY}>Keep</button>
      </div>
    </div>
  );
}
