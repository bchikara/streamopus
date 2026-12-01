'use client';

import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import { BTN_DANGER_SM, BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '../../ui';
import { EmptyState } from '../../states/EmptyState';
import { LinesSkeleton } from '../../states/Skeleton';
import { getKeys, revokeKey, type KeyList } from '@/lib/developer/api';
import { keyChip, lastUsedLine, maskedKey, type KeyView } from '@/lib/developer/view';
import { NewKeyDialog } from './NewKeyDialog';

/**
 * API keys of the current workspace. Rows after Linear's and Stripe's key
 * lists: name, the masked key, permissions, who made it, last use (with the
 * country, never an address), an expiry chip, and Revoke asked once inline
 * ("Revoke? [Revoke] [Keep]"). Revoked and expired keys stay listed, greyed,
 * for 90 days so a broken integration can be traced.
 */

function Row({ k, now, onRevoked }: { k: KeyView; now: number; onRevoked: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const chip = keyChip(k, now);
  const dead = k.state !== 'active';
  const revoke = async () => {
    setBusy(true);
    const r = await revokeKey(k.id);
    setBusy(false);
    if (r.ok) onRevoked(); else { setProblem(r.message); setAsking(false); }
  };
  return (
    <li className={`flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4 ${dead ? 'text-[#6B6F76]' : ''}`} data-testid="api-key-row">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium">
          {k.name}
          {k.kind === 'workspace' && <span className={CHIP}>Workspace</span>}
          {k.role === 'viewer' && <span className={CHIP}>Read only</span>}
          {chip && <span className={CHIP}>{chip.label}</span>}
        </p>
        <p className="font-mono text-[13px]">{maskedKey(k)}</p>
        <p className="text-[13px] text-[#4A4E55]">{k.scopes.join(', ')}</p>
        <p className="text-[13px] text-[#6B6F76]">{lastUsedLine(k, now)} · made by {k.mine ? 'you' : k.createdBy.name}</p>
        {problem && <p role="alert" className="text-[13px] text-[#FF3B1F]">{problem}</p>}
      </div>
      {!dead && (asking ? (
        <div className="flex items-center gap-2">
          <span className="text-[14px]">Revoke?</span>
          <button type="button" className={BTN_DANGER_SM} disabled={busy} onClick={() => { void revoke(); }}>Revoke</button>
          <button type="button" className={BTN_SECONDARY} autoFocus onClick={() => setAsking(false)}>Keep</button>
        </div>
      ) : <button type="button" className={BTN_SECONDARY} onClick={() => setAsking(true)}>Revoke</button>)}
    </li>
  );
}

export function ApiKeys() {
  const [data, setData] = useState<KeyList | null>(null);
  const [error, setError] = useState('');
  const [making, setMaking] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reload = useCallback(async () => {
    const r = await getKeys();
    setNow(Date.now());
    if (r.ok) { setData(r.value); setError(''); } else setError(r.message);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  if (error && !data) return <p role="status" className="text-[15px] text-[#4A4E55]">{error} <button type="button" className="underline" onClick={() => { void reload(); }}>Try again</button></p>;
  if (!data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading API keys" lines={3} /></div>;
  const add = <button type="button" className={BTN_PRIMARY_SM} onClick={() => setMaking(true)}><Plus size={16} aria-hidden />New key</button>;
  return (
    <section className="space-y-3" aria-labelledby="api-keys-h">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="api-keys-h" className="text-[15px] font-semibold">API keys</h3>
          <p className="text-[14px] text-[#4A4E55]">Each key reads and acts in {data.workspace.name} only, never more than you can.</p>
        </div>
        {data.keys.length > 0 && add}
      </div>
      {data.keys.length === 0
        ? <EmptyState icon={<KeyRound size={20} />} title="No API keys yet" body="Make a key to read your shows, recordings, transcripts, clips and posts from your own tools." action={add} />
        : <ul className={LIST_CARD}>{data.keys.map((k) => <Row key={k.id} k={k} now={now} onRevoked={() => { void reload(); }} />)}</ul>}
      <NewKeyDialog open={making} me={data} onClose={(made) => { setMaking(false); if (made) void reload(); }} />
    </section>
  );
}
