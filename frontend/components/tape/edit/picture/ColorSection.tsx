'use client';

import { useEffect } from 'react';
import { Pipette, Wand2 } from 'lucide-react';
import { LIMITS, type ColorKey, type Picture } from '@/lib/edit/picture';
import { pictureOf } from '@/lib/edit/pictureOps';
import { channelId } from '@/lib/edit/player/channel';
import { logger } from '@/lib/logger';
import type { Editor } from '../editor';
import { Section, SliderRow, TOOL_BTN, signed, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';
import { autoPicture, grab, matchPicture, videoOf, whiteFrom } from './sample';

/**
 * Colour of one person's picture. Order from iMovie's colour tools: the one-click fixes first
 * (Auto, white balance by clicking something white in the viewer, match to another camera), then
 * the few sliders people actually use (Clipchamp's "Adjust colours": exposure, contrast,
 * saturation, temperature), which the one-click fixes fill in so they can be refined.
 */

const SLIDERS: Array<{ key: ColorKey; label: string; step: number }> = [
  { key: 'exposure', label: 'Exposure', step: 0.05 },
  { key: 'brightness', label: 'Brightness', step: 0.02 },
  { key: 'contrast', label: 'Contrast', step: 0.02 },
  { key: 'saturation', label: 'Saturation', step: 0.02 },
  { key: 'temperature', label: 'Temperature', step: 0.02 },
  { key: 'tint', label: 'Tint', step: 0.02 },
];

const COLOR_ONLY: Array<keyof Picture> = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint', 'wb'];
/** A picture with its colour replaced by `colour` and its framing kept. */
const withColour = (p: Picture, colour: Picture): Picture => {
  const out: Picture = { ...p };
  for (const k of COLOR_ONLY) delete out[k];
  return { ...out, ...colour };
};

function useWhitePick(editor: Editor, target: PictureTarget) {
  const ui = usePictureUi();
  const on = ui.tool?.kind === 'white' && ui.tool.personId === target.personId && ui.tool.picture === target.kind;
  useEffect(() => {
    if (!on) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); pictureUi.setTool(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [on]);
  const start = () => {
    if (on) { pictureUi.setTool(null); return; }
    editor.player.pause();
    pictureUi.setTool({
      kind: 'white', personId: target.personId, picture: target.kind, src: target.here,
      onPick: (rgb) => {
        const wb = whiteFrom(rgb);
        if (!wb) { editor.store.say('That spot is too dark to tell. Click something white or light grey.'); return; }
        pictureUi.setTool(null);
        target.set({ ...target.picture, wb, temperature: 0, tint: 0 }, `Set ${target.name}’s white balance`);
        editor.store.say('White balance set');
      },
    });
  };
  return { on, start };
}

function MatchTo({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const others = editor.sources.people.filter((p) => p.id !== target.personId && p.video);
  if (others.length === 0) return null;
  const match = (otherId: string) => {
    const mine = videoOf(target.seatId);
    const theirs = videoOf(channelId(otherId, 'camera', target.here));
    const a = mine ? grab(mine, 240) : null;
    const b = theirs ? grab(theirs, 240) : null;
    if (!a || !b) { editor.store.say('Play to a moment where both people are on screen, then match.'); return; }
    try {
      const other = pictureOf(editor.store.doc, otherId, 'camera', target.here) ?? {};
      const name = others.find((p) => p.id === otherId)?.name ?? 'them';
      target.set(withColour(target.picture, matchPicture(a, target.picture, b, other)), `Matched ${target.name}’s colour to ${name}`);
    } catch (e) {
      logger.warn('picture: match colour failed', e);
      editor.store.say('The colour could not be matched here.');
    }
  };
  return (
    <label className="flex items-center gap-2 text-[12px] text-[#4A4E55]">
      <span className="shrink-0">Match colour to</span>
      <select aria-label="Match colour to" value="" onChange={(e) => { if (e.target.value) match(e.target.value); }} data-testid="picture-match"
        className="min-w-0 flex-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[13px] text-black">
        <option value="">Choose a person</option>
        {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
}

export function ColorSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const white = useWhitePick(editor, target);
  const p = target.picture;
  const auto = () => {
    const v = videoOf(target.seatId);
    const f = v ? grab(v, 240) : null;
    if (!f) { editor.store.say('Play to a moment where the picture shows, then try Auto.'); return; }
    target.set(withColour(p, { ...autoPicture(f), brightness: p.brightness, saturation: p.saturation }), `Auto colour for ${target.name}`);
  };
  return (
    <Section title="Colour">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={TOOL_BTN} onClick={auto} data-testid="picture-auto"><Wand2 size={14} aria-hidden /> Auto</button>
        <button type="button" className={TOOL_BTN} aria-pressed={white.on} onClick={white.start} data-testid="picture-white"><Pipette size={14} aria-hidden /> White balance</button>
      </div>
      {white.on && <p role="status" className="rounded-[10px] bg-[#F4FBD0] px-2.5 py-1.5 text-[12px] text-black">Click something white or light grey in {target.name}’s picture. Esc to stop.</p>}
      {p.wb && <p className="text-[12px] text-[#4A4E55]">White balance set. <button type="button" className="underline" onClick={() => { const next = { ...p }; delete next.wb; target.set(next, `Removed ${target.name}’s white balance`); }}>Remove</button></p>}
      <MatchTo editor={editor} target={target} />
      {SLIDERS.map((s) => (
        <SliderRow key={s.key} label={s.label} testId={`picture-${s.key}`} value={p[s.key] ?? 0} min={LIMITS[s.key][0]} max={LIMITS[s.key][1]} step={s.step}
          show={s.key === 'exposure' ? (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}` : signed}
          onChange={(v) => target.preview({ ...p, [s.key]: v })} onDone={() => target.settle(`Changed ${target.name}’s ${s.label.toLowerCase()}`)}
          onReset={() => target.set({ ...p, [s.key]: 0 }, `Reset ${target.name}’s ${s.label.toLowerCase()}`)} />
      ))}
    </Section>
  );
}
