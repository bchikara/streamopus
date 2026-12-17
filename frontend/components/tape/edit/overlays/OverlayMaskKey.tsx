'use client';

import { Pipette } from 'lucide-react';
import { Section } from '@/components/tape/setups/scenes/Inspector';
import { Switch } from '@/components/tape/settings/parts';
import { BG_LIMITS, DEFAULT_KEY, cleanKey, type ChromaKey } from '@/lib/edit/background';
import type { EditDoc, EditOverlay } from '@/lib/edit/doc';
import { cleanMask, type ShapeMask } from '@/lib/edit/shapeMask';
import type { Editor } from '../editor';
import { MaskControls } from '../mask/MaskControls';
import { SliderRow, TOOL_BTN, percent } from '../picture/controls';
import { overlayTools, useOverlayTools } from './toolState';

/**
 * An added image's or video's shape mask, and an added video's chroma key (B-roll shot on a green screen).
 *
 * Pattern (design-inspiration): CapCut's Chroma key is a switch, a colour picker used on the viewer and Intensity /
 * Shadow sliders; Premiere's Ultra Key and DaVinci's 3D keyer pick on the viewer and keep a few sliders (matte,
 * spill). The camera's green screen here (picture/BackgroundSection.tsx) already follows OBS's three sliders, so an
 * added video uses the very same ones: one switch, Pick screen colour on the preview, Similarity, Smoothness, Spill.
 */

function withOverlay(doc: EditDoc, id: string, change: (o: EditOverlay) => EditOverlay): EditDoc {
  return { ...doc, overlays: doc.overlays.map((o) => (o.id === id ? change(o) : o)) };
}
function setField<K extends 'mask' | 'key'>(o: EditOverlay, k: K, v: EditOverlay[K] | undefined): EditOverlay {
  const next = { ...o };
  if (v === undefined) delete next[k];
  else next[k] = v;
  return next;
}

function MaskPart({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const tools = useOverlayTools();
  const { store } = editor;
  const write = (next: ShapeMask | undefined) => withOverlay(store.current(), overlay.id, (o) => setField(o, 'mask', next ? cleanMask(next) : undefined));
  return (
    <Section title="Mask">
      <MaskControls mask={overlay.mask} name={overlay.layer.name} editing={tools.mask === overlay.id}
        onEdit={(on) => overlayTools.setMask(on ? overlay.id : null)}
        set={(next, label) => store.commit(write(next), label)} preview={(next) => store.preview(write(next))} settle={(label) => store.settle(label)} />
    </Section>
  );
}

function KeyPart({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const tools = useOverlayTools();
  const { store } = editor;
  const key = overlay.key;
  const name = overlay.layer.name;
  const write = (next: ChromaKey | undefined) => withOverlay(store.current(), overlay.id, (o) => setField(o, 'key', next ? cleanKey(next) : undefined));
  const picking = tools.pick === overlay.id;
  const slider = (k: 'similarity' | 'smoothness' | 'spill', label: string, step: number) => key && (
    <SliderRow label={label} value={key[k]} min={BG_LIMITS[k][0]} max={BG_LIMITS[k][1]} step={step} show={percent} testId={`overlay-key-${k}`}
      onChange={(v) => store.preview(write({ ...key, [k]: v }))} onDone={() => store.settle(`${name}: chroma key ${label.toLowerCase()}`)}
      onReset={() => store.commit(write({ ...key, [k]: DEFAULT_KEY[k] }), `${name}: chroma key ${label.toLowerCase()}`)} />
  );
  return (
    <Section title="Chroma key">
      <div className="space-y-2.5" data-testid="overlay-key" data-on={key ? 'on' : 'off'}>
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#4A4E55]">
          <span>Remove a green or blue screen</span>
          <Switch label="Chroma key" on={Boolean(key)} onChange={(on) => { if (!on) overlayTools.setPick(null); store.commit(write(on ? DEFAULT_KEY : undefined), `${name}: chroma key ${on ? 'on' : 'off'}`); }} />
        </div>
        {key && (
          <>
            <div className="flex items-center gap-2">
              <button type="button" className={TOOL_BTN} aria-pressed={picking} data-testid="overlay-key-pick-button" onClick={() => overlayTools.setPick(picking ? null : overlay.id)}>
                <Pipette size={14} aria-hidden />{picking ? 'Click the screen in the preview' : 'Pick screen colour'}
              </button>
              <span className="h-6 w-6 rounded-full border-[1.5px] border-black" style={{ background: key.color }} aria-label={`Screen colour ${key.color}`} data-testid="overlay-key-colour" />
            </div>
            {slider('similarity', 'Similarity', 0.01)}
            {slider('smoothness', 'Smoothness', 0.01)}
            {slider('spill', 'Spill', 0.05)}
          </>
        )}
      </div>
    </Section>
  );
}

/** The Mask and Chroma key sections for an added image or video; nothing for other layers. */
export function OverlayMaskKey({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const type = overlay.layer.type;
  if (type !== 'image' && type !== 'video') return null;
  return (
    <>
      <MaskPart editor={editor} overlay={overlay} />
      {type === 'video' && <KeyPart editor={editor} overlay={overlay} />}
    </>
  );
}
