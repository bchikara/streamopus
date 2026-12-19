'use client';

import { Diamond, Trash2 } from 'lucide-react';
import { editedToSource, sourceToEdited } from '@/lib/edit/doc';
import { EASE_LABEL, EASES, KEY_SNAP_SEC, type Ease } from '@/lib/edit/keyframes';
import { addTileKey, clearTileKeys, removeTileKey, setTileAt, setTileKeyEase, tileKeysOf, type TileField } from '@/lib/edit/tileKeyOps';
import { TILE_KEY_LIMITS, tileValuesAt } from '@/lib/edit/tileKeys';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { Section, SliderRow, percent, type PictureTarget } from './controls';

/**
 * Keyframes on this person's tile (lib/edit/tileKeys.ts): its place, size, rotation and opacity over time, the
 * same model and easing set as added sources (overlays/Keyframes.tsx, CapCut's): "Add keyframe" records the tile as
 * it is at the playhead; after that, moving a slider changes the keyframe at the playhead or adds one there.
 * Premiere's Motion controls (Position, Scale, Rotation, Opacity with a stopwatch per value) are the reference for
 * the rows. Punch-ins and keyframes do not fight: a punch-in zooms the picture inside the tile, keyframes move the
 * whole tile, and both apply; the section says so when this person has both.
 */

const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
const ROWS: Array<{ key: TileField; label: string; step: number; show: (v: number) => string }> = [
  { key: 'x', label: 'Left, right', step: 0.5, show: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}%` },
  { key: 'y', label: 'Up, down', step: 0.5, show: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}%` },
  { key: 's', label: 'Scale', step: 0.01, show: percent },
  { key: 'r', label: 'Rotation', step: 1, show: (v) => `${Math.round(v)}°` },
  { key: 'o', label: 'Opacity', step: 0.01, show: percent },
];
const NEUTRAL: Record<TileField, number> = { x: 0, y: 0, s: 1, r: 0, o: 1 };

function KeyList({ editor, target, at }: { editor: Editor; target: PictureTarget; at: number }) {
  const { store, player } = editor;
  const kind = target.kind;
  const keys = tileKeysOf(store.doc, target.personId, kind);
  const commit = (next: ReturnType<typeof addTileKey>, label: string) => { if (next) store.commit(next, label); };
  if (keys.length === 0) return null;
  return (
    <ul aria-label="Tile keyframes" className={`${LIST_CARD} !rounded-[14px]`}>
      {keys.map((k, i) => {
        const edited = sourceToEdited(store.doc, k.t);
        const label = edited === null ? 'Cut' : timecode(edited, true);
        return (
          <li key={`${k.t}-${i}`} data-testid="tile-key-row" className="flex items-center gap-2 px-2.5 py-1.5 text-[12px]">
            <button type="button" disabled={edited === null} onClick={() => edited !== null && player.seek(edited)} title="Go to this keyframe" className={`flex items-center gap-1 rounded-[6px] px-1 tabular-nums hover:bg-[#F1F2F4] ${FOCUS}`}>
              <Diamond size={11} aria-hidden className={Math.abs(k.t - at) < KEY_SNAP_SEC ? 'fill-[#C7F000]' : ''} /> {label}
            </button>
            {i < keys.length - 1 ? (
              <select value={k.ease ?? 'linear'} aria-label={`Easing after the keyframe at ${label}`} onChange={(e) => commit(setTileKeyEase(store.doc, target.personId, kind, k.t, e.target.value as Ease), 'Keyframe easing')}
                className={`min-w-0 flex-1 rounded-[8px] border border-[#C9CDD2] bg-white px-1.5 py-0.5 text-[12px] ${FOCUS}`}>
                {EASES.map((e) => <option key={e} value={e}>{EASE_LABEL[e]}</option>)}
              </select>
            ) : <span className="flex-1 text-[#6B6F76]">Holds from here</span>}
            <button type="button" onClick={() => commit(removeTileKey(store.doc, target.personId, kind, k.t), 'Removed a tile keyframe')} aria-label={`Delete the keyframe at ${label}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><Trash2 size={12} aria-hidden /></button>
          </li>
        );
      })}
    </ul>
  );
}

export function TileMotionSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const { store, player } = editor;
  const t = useEditedTime(player, 15);
  const at = Math.round(editedToSource(store.doc, t) * 1000) / 1000;
  const kind = target.kind;
  const keys = tileKeysOf(store.doc, target.personId, kind);
  const v = tileValuesAt(keys, at);
  const onKey = keys.some((k) => Math.abs(k.t - at) < KEY_SNAP_SEC);
  const punched = (store.doc.zooms ?? []).some((z) => !z.person || z.person === target.personId);
  const what = kind === 'screen' ? 'screen' : 'tile';
  const change = (field: TileField, value: number) => { const next = setTileAt(store.current(), target.personId, kind, at, { [field]: value }); if (next) store.preview(next); };
  return (
    <Section title="Tile keyframes" aside={keys.length > 0 ? <button type="button" className="text-[12px] font-medium underline" onClick={() => { const next = clearTileKeys(store.doc, target.personId, kind); if (next) store.commit(next, `Removed ${target.name}’s tile keyframes`); }}>Remove all</button> : undefined}>
      <div data-testid="tile-keyframes" className="space-y-2">
        <button type="button" data-testid="tile-key-add" disabled={onKey} className={SMALL} onClick={() => { const live = player.time; const doc = store.current(); const next = addTileKey(doc, target.personId, kind, Math.round(editedToSource(doc, live) * 1000) / 1000); if (next) store.commit(next, `Tile keyframe at ${timecode(live, true)}`); }}>
          <Diamond size={12} aria-hidden /> {onKey ? 'Keyframe here' : 'Add keyframe'}
        </button>
        <p className="text-[12px] leading-snug text-[#4A4E55]">
          {keys.length === 0 ? `Adds where the ${what} is now. Then move the playhead and change it below: a keyframe is added there.` : `Changes below go to the keyframe at the playhead.`}
        </p>
        {punched && <p data-testid="tile-key-punch-note" className="rounded-[10px] bg-[#F6F7F8] px-2.5 py-1.5 text-[12px] leading-snug text-black">Punch-ins zoom the picture inside the {what}; keyframes move the whole {what}. Both apply.</p>}
        {keys.length > 0 && ROWS.map((r) => (
          <SliderRow key={r.key} label={r.label} testId={`tile-key-${r.key}`} value={v[r.key]} min={TILE_KEY_LIMITS[r.key][0]} max={r.key === 's' ? 3 : TILE_KEY_LIMITS[r.key][1]} step={r.step} show={r.show}
            onChange={(x) => change(r.key, x)} onDone={() => store.settle(`Changed ${target.name}’s ${what} ${r.label.toLowerCase()}`)}
            onReset={() => { const next = setTileAt(store.doc, target.personId, kind, at, { [r.key]: NEUTRAL[r.key] }); if (next) store.commit(next, `Reset ${r.label.toLowerCase()}`); }} />
        ))}
        <KeyList editor={editor} target={target} at={at} />
      </div>
    </Section>
  );
}
