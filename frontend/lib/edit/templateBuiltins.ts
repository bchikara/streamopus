/**
 * The built-in edit templates: a few starting points for the shows people make most (podcast
 * episode, vertical short, interview clip, audio podcast), not a style library. Every colour and
 * font is a brand token (`@accent`, `@heading`...), so each one is drawn in the person's own brand
 * kit, as Riverside's theme presets pick up the brand. They are read only; "Make a copy" saves one
 * as the person's own template, which they can then rename and update from an edit.
 * Checked by lib/edit/__checks__/templates.check.mjs.
 */

import { presetById } from './captionLook';
import { TITLE_TEMPLATES } from './titles';
import type { EditTemplate, TemplateTitle, TemplateTitleLook } from './templates';

const motionOf = (look: TemplateTitleLook) => TITLE_TEMPLATES.find((t) => t.look === look);

/** A template title in the brand kit's own style (the lower third follows the brand's name tag style). */
function brandTitle(look: TemplateTitleLook, extra: Partial<TemplateTitle> = {}): TemplateTitle {
  const t = motionOf(look);
  const card = look !== 'lower';
  return {
    look, sec: t?.sec ?? 4, style: 'brand', font: '@heading', color: '@text', accent: '@accent',
    background: card ? (look === 'chapter' ? '@background:eb' : '@background') : '@background:e6', size: 1, logo: look === 'opening' || look === 'end',
    ...(t?.enter ? { enter: t.enter } : {}), ...(t?.exit ? { exit: t.exit } : {}), ...extra,
  };
}

const END_WORDS = { title: 'Thanks for watching', subtitle: 'New episodes every week', text: '' };

export const BUILTIN_PREFIX = 'builtin:';

export const BUILTIN_TEMPLATES: EditTemplate[] = [
  {
    id: `${BUILTIN_PREFIX}podcast`, name: 'Podcast episode', builtin: true, hint: 'Full episode for YouTube: opening title, names, chapter cards, end card',
    look: {
      v: 1, canvas: 'landscape', layout: { rule: 'follow', style: 'speaker' }, captions: { on: false, style: 'clean' },
      titles: [brandTitle('opening'), brandTitle('lower'), brandTitle('chapter'), brandTitle('end', { words: END_WORDS })],
      transitions: { look: { kind: 'dissolve', dur: 0.5 }, all: false },
      audio: { loudness: '-14', enhance: true, enhanceLevel: 'light' }, voice: { eq: 'boost' }, exportPreset: 'youtube',
    },
  },
  {
    id: `${BUILTIN_PREFIX}short`, name: 'Vertical short', builtin: true, hint: '9:16 for Shorts, Reels and TikTok: big captions, the speaker full frame',
    look: {
      v: 1, canvas: 'portrait', layout: { rule: 'follow', style: 'solo' },
      captions: { on: true, style: 'shorts', look: presetById('shorts')?.look },
      titles: [brandTitle('lower', { sec: 3 })],
      audio: { loudness: '-14', enhance: true, enhanceLevel: 'light' }, voice: { eq: 'boost' }, exportPreset: 'vertical',
    },
  },
  {
    id: `${BUILTIN_PREFIX}interview`, name: 'Interview clip', builtin: true, hint: 'Square clip: side by side, brand captions, names and an end card',
    look: {
      v: 1, canvas: 'square', layout: { rule: 'all', kind: 'split' },
      captions: { on: true, style: 'brand', look: presetById('brand')?.look },
      titles: [brandTitle('lower'), brandTitle('end', { words: END_WORDS })],
      transitions: { look: { kind: 'black', dur: 0.4 }, all: false },
      audio: { loudness: '-14', enhance: true, enhanceLevel: 'light' }, exportPreset: 'square',
    },
  },
  {
    id: `${BUILTIN_PREFIX}audio`, name: 'Audio podcast', builtin: true, hint: 'MP3 for podcast apps: -16 LUFS, clean voices, chapters',
    look: {
      v: 1, captions: { on: false, style: 'clean' },
      audio: { loudness: '-16', enhance: true, enhanceLevel: 'strong' }, voice: { eq: 'boost' }, exportPreset: 'podcast',
    },
  },
];

export const builtinById = (id: string): EditTemplate | undefined => BUILTIN_TEMPLATES.find((t) => t.id === id);
