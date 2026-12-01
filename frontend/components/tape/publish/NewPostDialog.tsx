'use client';

import { useEffect, useState } from 'react';
import { Film, Scissors } from 'lucide-react';
import { Modal } from '@/components/cue/Modal';
import { BTN_SECONDARY, FOCUS_INSET, LIST_CARD } from '../ui';
import { listSources, type SourceItem, type SourceRef } from '@/lib/social/socialApi';
import { RowsSkeleton } from '../states/Skeleton';
import { PublishComposer } from './PublishComposer';

/**
 * "New post" from Library > Posts (Buffer's and Later's "Create post" from
 * the planner): pick one of the workspace's finished exports or clips, then
 * the same composer as Publish on the export itself. Nothing unfinished is
 * listed.
 */

const length = (s?: number): string => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

function SourceList({ items, onPick }: { items: SourceItem[]; onPick: (s: SourceItem) => void }) {
  return (
    <ul className={`max-h-[55vh] overflow-y-auto ${LIST_CARD}`}>
      {items.map((s) => (
        <li key={`${s.kind}-${s.id}`}>
          <button type="button" onClick={() => onPick(s)} className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#F6F7F8] ${FOCUS_INSET}`} data-testid="new-post-source">
            {s.kind === 'clip' ? <Scissors size={18} aria-hidden /> : <Film size={18} aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{s.name}</span>
              <span className="block text-[13px] text-[#6B6F76]">{s.kind === 'clip' ? 'Clip' : 'Export'}{s.showName ? ` · ${s.showName}` : ''}{s.durationSec ? ` · ${length(s.durationSec)}` : ''}{s.aspect ? ` · ${s.aspect}` : ''}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NewPostDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [items, setItems] = useState<SourceItem[] | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<SourceRef | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void listSources().then((r) => { if (!live) return; if (r.ok) setItems(r.value); else setError(r.message); });
    return () => { live = false; };
  }, [open]);

  if (picked) return <PublishComposer source={picked} open={open} onClose={onClose} />;
  const footer = <div className="flex justify-end"><button type="button" onClick={onClose} className={BTN_SECONDARY}>Cancel</button></div>;
  return (
    <Modal open={open} onClose={onClose} title="New post" description="Pick a finished export or clip to post." maxWidth="max-w-xl" footer={footer}>
      {error ? <p role="alert" className="text-[15px] text-[#C42A14]">{error}</p>
        : !items ? <RowsSkeleton label="Loading videos" rows={4} />
          : items.length ? <SourceList items={items} onPick={(s) => setPicked({ kind: s.kind, id: s.id, aspect: s.aspect })} />
            : <p className="rounded-[14px] bg-[#F6F7F8] p-4 text-[15px]">No finished videos yet. Export an edit or make a clip file, then post it from here.</p>}
    </Modal>
  );
}
