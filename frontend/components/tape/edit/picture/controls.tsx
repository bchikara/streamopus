'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { editedToSource } from '@/lib/edit/doc';
import type { Picture } from '@/lib/edit/picture';
import { hasOwnFor, pictureOf, setPicture, type PictureKind } from '@/lib/edit/pictureOps';
import { channelId } from '@/lib/edit/player/channel';
import { FOCUS, RANGE } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';

/** Shared pieces of the picture inspector (PicturePanel.tsx): what is being adjusted, and a slider row. */

export interface PictureTarget {
  personId: string;
  name: string;
  kind: PictureKind;
  /** The added source being adjusted on its own, or null for the person's settings everywhere. */
  src: string | null;
  /** The source playing at the playhead (whose files the tools read). */
  here: string | null;
  /** The tile showing this picture now (for reading its frame). */
  seatId: string;
  picture: Picture;
  /** One undo step. */
  set: (next: Picture, label: string) => void;
  /** Shown at once while a slider moves; `settle` makes it one undo step. */
  preview: (next: Picture) => void;
  settle: (label: string) => void;
}

export function usePictureTarget(editor: Editor, personId: string, kind: PictureKind): PictureTarget {
  const { store } = editor;
  const t = useEditedTime(editor.player, 4);
  const here = editor.sources.at(editedToSource(store.doc, t)).id;
  const src = hasOwnFor(store.doc, personId, here) ? here : null;
  const name = editor.sources.people.find((p) => p.id === personId)?.name ?? 'This person';
  const picture = useMemo(() => pictureOf(store.doc, personId, kind, src) ?? {}, [store.doc, personId, kind, src]);
  return {
    personId, name, kind, src, here, seatId: channelId(personId, kind, here), picture,
    set: (next, label) => store.commit(setPicture(store.doc, personId, kind, next, src), label),
    preview: (next) => store.preview(setPicture(store.current(), personId, kind, next, src)),
    settle: (label) => store.settle(label),
  };
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="space-y-2.5 px-3.5 py-3">
      <div className="flex items-center justify-between gap-2"><h3 className="text-[13px] font-semibold">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

/**
 * One adjustment: label, slider, value. Dragging is seen live and becomes one undo step on release
 * (the People panel's volume works the same); double-click puts it back to its middle.
 * Lumetri's and Resolve's panels: every row the same, labels in one column (one weight, one colour), the
 * slider, the value right-aligned in one column. A changed value is not shown by a bolder label (that made
 * rows look different for no reason the eye could read); the value says it.
 */
export function SliderRow({ label, value, min, max, step, show, onChange, onDone, onReset, testId }: {
  label: string; value: number; min: number; max: number; step: number; show: (v: number) => string;
  onChange: (v: number) => void; onDone: () => void; onReset: () => void; testId?: string;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <label className={ROW}>
      <span className={ROW_LABEL}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={show(value)} data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} onBlur={() => { if (focus) onDone(); setFocus(false); }} onFocus={() => setFocus(true)}
        onDoubleClick={onReset} className={`${RANGE} flex-1`} />
      <span className={ROW_VALUE}>{show(value)}</span>
    </label>
  );
}

/** A slider row's parts (SliderRow), for rows built by hand that must line up with it. */
export const ROW = 'flex items-center gap-2.5 text-[12px] text-[#4A4E55]';
export const ROW_LABEL = 'w-[74px] shrink-0';
export const ROW_VALUE = 'w-11 shrink-0 text-right tabular-nums text-black';

export const TOOL_BTN = `inline-flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;
export const ICON_BTN = `grid h-8 w-8 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;

export const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
export const percent = (v: number) => `${Math.round(v * 100)}%`;
