'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ImagePlus, Loader2 } from 'lucide-react';
import { CUE_LOOK, isHex, pageColors, type BrandLook } from '@/lib/webinar/brandTheme';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';
import { FieldsEditor } from './FieldsEditor';
import { AgendaEditor, SpeakersEditor } from './SpeakersEditor';
import { PagePreview } from './PagePreview';
import { coverEmbed, slugify, uploadPicture } from './pageApi';
import { VersionHistory } from '../versions/VersionHistory';
import { EMPTY_PAGE, loadSettings, saveSettings, type Choices, type PageBrand, type PageDesign, type WebinarField, type WebinarSettings } from './api';

/**
 * The registration page editor (tracker web-branded-pages-crm): the page's
 * address, its look (brand kit and theme, with contrast warnings), cover,
 * questions, speakers, agenda and thank-you, beside a live preview of the
 * real page (Livestorm's registration page editor and Typeform's builder:
 * settings on the left, the page as visitors see it on the right, updated as
 * you type; HubSpot forms for the question list). Saved with one button; the
 * server checks everything again.
 */

interface Draft { slug: string; brandId: string; fields: WebinarField[]; page: PageDesign; video: string }

const draftOf = (w: WebinarSettings): Draft => {
  const page = w.page ?? EMPTY_PAGE;
  return { slug: w.slug ?? '', brandId: w.brandId ?? '', fields: w.fields, page, video: page.cover.kind === 'video' ? page.cover.url : '' };
};

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2 p-4 sm:p-5">
      <p className="text-[15px] font-semibold">{title}</p>
      {hint && <p className="text-[14px] text-[#4A4E55]">{hint}</p>}
      {children}
    </div>
  );
}

/** The look the preview draws: the picked kit, or what the server resolved for "Automatic". */
function lookOf(d: Draft, w: WebinarSettings, choices: Choices): PageBrand {
  const kit = choices.brands.find((b) => b.id === d.brandId);
  if (!kit) return d.brandId === (w.brandId ?? '') && w.brand ? w.brand : CUE_LOOK;
  const hex = (v: unknown, def: string) => (isHex(v) ? v : def);
  return {
    name: kit.name, accent: hex(kit.accent, CUE_LOOK.accent), background: hex(kit.background, '#FFFFFF'), text: hex(kit.text, '#000000'),
    fonts: kit.fonts ?? CUE_LOOK.fonts, logo: kit.logo ?? '',
  } satisfies BrandLook;
}

function CoverRow({ d, set }: { d: Draft; set: (p: Partial<Draft>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const kind = d.page.cover.kind;
  const page = (cover: PageDesign['cover']) => set({ page: { ...d.page, cover } });
  const pick = (k: PageDesign['cover']['kind']) => page(
    k === 'video' ? { kind: 'video', url: coverEmbed(d.video) } : k === 'image' ? { kind: 'image', url: kind === 'image' ? d.page.cover.url : '' } : { kind: 'none', url: '' },
  );
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setNote(null);
    const r = await uploadPicture(f);
    setBusy(false);
    if ('url' in r) page({ kind: 'image', url: r.url }); else setNote(r.error);
  };
  return (
    <Row title="Cover" hint="A wide picture or a YouTube or Vimeo video under the title.">
      <div role="radiogroup" aria-label="Cover" className={`${SEGMENTED} w-fit`}>
        {(['none', 'image', 'video'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => pick(k)} className={SEGMENT}>
            {k === 'none' ? 'None' : k === 'image' ? 'Picture' : 'Video'}
          </button>
        ))}
      </div>
      {kind === 'image' && (
        <div className="flex items-center gap-3">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={BTN_SECONDARY}>{busy ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />} {d.page.cover.url ? 'Change picture' : 'Upload a picture'}</button>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
        </div>
      )}
      {kind === 'video' && (
        <input type="url" aria-label="Cover video link" placeholder="https://www.youtube.com/watch?v=..." value={d.video}
          onChange={(e) => set({ video: e.target.value, page: { ...d.page, cover: { kind: 'video', url: coverEmbed(e.target.value) } } })} className={INPUT} />
      )}
      {kind === 'video' && d.video && !coverEmbed(d.video) && <p className="text-[14px] text-[#4A4E55]">Use a YouTube or Vimeo link.</p>}
      {note && <p role="alert" className="text-[14px] text-[#C42A14]">{note}</p>}
    </Row>
  );
}

function LookRow({ d, set, choices, look }: { d: Draft; set: (p: Partial<Draft>) => void; choices: Choices; look: PageBrand }) {
  const warnings = pageColors(look, d.page.theme).warnings;
  return (
    <Row title="Look" hint="The page, thank-you, watch and replay pages use this brand kit's logo, colours and fonts.">
      <select aria-label="Brand kit" value={d.brandId} onChange={(e) => set({ brandId: e.target.value })} className={`${INPUT} max-w-[320px]`}>
        <option value="">Automatic (the setup&apos;s or your newest)</option>
        {choices.brands.map((b) => <option key={b.id} value={b.id}>{b.name}{b.isDefault ? ' (workspace default)' : ''}</option>)}
      </select>
      <div role="radiogroup" aria-label="Page colours" className={`${SEGMENTED} w-fit`}>
        <button type="button" role="radio" aria-checked={d.page.theme === 'light'} onClick={() => set({ page: { ...d.page, theme: 'light' } })} className={SEGMENT}>Light page</button>
        <button type="button" role="radio" aria-checked={d.page.theme === 'brand'} onClick={() => set({ page: { ...d.page, theme: 'brand' } })} className={SEGMENT}>Brand colours</button>
      </div>
      {warnings.length > 0 && (
        <ul aria-label="Contrast" className="space-y-1">
          {warnings.map((w) => <li key={w} className="flex items-start gap-2 text-[14px] text-[#4A4E55]"><AlertTriangle size={15} aria-hidden className="mt-0.5 shrink-0 text-black" /> {w}</li>)}
        </ul>
      )}
    </Row>
  );
}

function ThanksRow({ d, set }: { d: Draft; set: (p: Partial<Draft>) => void }) {
  const t = d.page.thankYou;
  const put = (p: Partial<PageDesign['thankYou']>) => set({ page: { ...d.page, thankYou: { ...t, ...p } } });
  return (
    <Row title="Thank-you" hint="Shown once someone registers, above their watch link. Optionally send them on to your own page after a few seconds.">
      <textarea aria-label="Thank-you message" rows={3} maxLength={1000} placeholder="Thanks for registering! Bring your questions." value={t.message} onChange={(e) => put({ message: e.target.value })} className={INPUT} />
      <input type="url" aria-label="Then go to" placeholder="https://your-site.com/thanks (optional)" value={t.redirectUrl} onChange={(e) => put({ redirectUrl: e.target.value })} className={INPUT} />
      {t.redirectUrl && !/^https:\/\/[^/\s]+\.[^/\s]+/.test(t.redirectUrl) && <p className="text-[14px] text-[#4A4E55]">Use a full https:// address.</p>}
    </Row>
  );
}

export function PageDesigner({ sessionId, settings, choices, onSaved }: { sessionId: string; settings: WebinarSettings; choices: Choices; onSaved: (w: WebinarSettings) => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(settings));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const set = (p: Partial<Draft>) => { setD((prev) => ({ ...prev, ...p })); setNote(null); };
  const look = useMemo(() => lookOf(d, settings, choices), [d, settings, choices]);
  const origin = useMemo(() => { try { return new URL(settings.url).origin; } catch { return ''; } }, [settings.url]);
  const save = async () => {
    setBusy(true);
    const c = d.page.cover;
    const cover = c.kind === 'video' ? { kind: 'video' as const, url: d.video } : c.kind === 'image' && !c.url ? { kind: 'none' as const, url: '' } : c;
    const page = { ...d.page, cover };
    const r = await saveSettings(sessionId, { slug: d.slug.trim(), brandId: d.brandId || null, fields: d.fields, page }).catch(() => 'Could not reach Cue. Try again.');
    if (typeof r === 'string') setNote(r); else { onSaved(r); setD(draftOf(r)); setVersion((v) => v + 1); setNote('Saved'); }
    setBusy(false);
  };
  // A restored version is the page now: the editor and the preview reload it from the server.
  const restored = async () => {
    const r = await loadSettings(sessionId).catch(() => null);
    if (r?.webinar) { onSaved(r.webinar); setD(draftOf(r.webinar)); setVersion((v) => v + 1); setNote('Restored'); }
  };
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <div className={LIST_CARD}>
          <Row title="Page address" hint="Leave empty to keep the random address. Old links keep working.">
            <div className="flex items-center gap-1 rounded-[12px] border-[1.5px] border-black bg-white pl-3 focus-within:shadow-[0_0_0_3px_#C7F000]">
              <span className="shrink-0 text-[14px] text-[#4A4E55]">{origin}/register/</span>
              <input aria-label="Page address" placeholder={settings.publicId} maxLength={60} value={d.slug} onChange={(e) => set({ slug: slugify(e.target.value) })} className="min-w-0 flex-1 bg-transparent py-2.5 pr-3 text-[15px] outline-none" />
            </div>
          </Row>
          <LookRow d={d} set={set} choices={choices} look={look} />
          <CoverRow d={d} set={set} />
          <Row title="Questions" hint="Email and name are always asked, email first. Answers show in the registrant list, attendee analytics and both CSVs."><FieldsEditor fields={d.fields} onChange={(fields) => set({ fields })} /></Row>
          <Row title="Speakers"><SpeakersEditor speakers={d.page.speakers} onChange={(speakers) => set({ page: { ...d.page, speakers } })} /></Row>
          <Row title="Agenda"><AgendaEditor agenda={d.page.agenda} onChange={(agenda) => set({ page: { ...d.page, agenda } })} /></Row>
          <ThanksRow d={d} set={set} />
        </div>
        <div className="flex items-center gap-3">
          <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>{busy && <Loader2 size={16} className="animate-spin" />} Save page</button>
          {note && <p role="status" className="text-[15px] text-[#4A4E55]">{note}</p>}
        </div>
        <details data-testid="page-history" className="rounded-[16px] border-[1.5px] border-[#E3E5E8] p-3">
          <summary className="cursor-pointer text-[14px] font-medium">Earlier versions of this page</summary>
          <div className="mt-3"><VersionHistory kind="webinar-page" id={sessionId} refreshKey={version} onRestored={() => void restored()} /></div>
        </details>
      </div>
      <div className="xl:sticky xl:top-6 xl:self-start">
        <PagePreview publicId={settings.publicId} version={version} draft={{ fields: d.fields, page: d.page, brand: look }} />
      </div>
    </div>
  );
}
