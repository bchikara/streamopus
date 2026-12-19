'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, Check, Star, Upload, X } from 'lucide-react';
import { BTN_SECONDARY, CHIP, FOCUS, INPUT } from '../ui';
import { assetUrl } from '@/lib/stage/assets';
import type { Brand } from '@/lib/stage/brand';
import { contrast } from '@/lib/webinar/brandTheme';
import { FilePick } from './scenes/SourceFields';
import { uploadBrandFont } from './api';

/**
 * The workspace parts of a brand kit (collab-brand-kit). Pattern: Canva's
 * Brand Kit, where one kit is the team's default and sits on top, logos come
 * as light and dark variants, fonts can be uploaded, colours are warned about
 * (never blocked) when they are hard to read, and the brand voice is written
 * once for every AI draft. Owners and admins change the kit; everyone else
 * sees it read-only and uses it.
 */

const H = 'text-[13px] font-semibold uppercase tracking-[0.06em] text-[#6B6F76]';

/** The pairs Cue draws together and the ratio each needs (WCAG: 4.5 text, 3 graphics); twin of backend utils/brandContrast.ts. */
const PAIRS = [
  { label: 'Text on background', fg: 'text', bg: 'background', min: 4.5 },
  { label: 'Text on surface', fg: 'text', bg: 'surface', min: 4.5 },
  { label: 'Accent on background', fg: 'accent', bg: 'background', min: 3 },
  { label: 'Pill name tag text on accent', fg: 'background', bg: 'accent', min: 3 },
  { label: 'Primary on surface', fg: 'primary', bg: 'surface', min: 3 },
] as const;

export function contrastIssues(colors: Brand['colors']): Array<{ label: string; ratio: number; min: number }> {
  return PAIRS.map((p) => ({ label: p.label, min: p.min, ratio: Math.round(contrast(colors[p.fg].slice(0, 7), colors[p.bg].slice(0, 7)) * 10) / 10 }))
    .filter((p) => p.ratio < p.min);
}

/** Calm warning under the colours: one line per pair that is hard to read, resolved state when all pass. */
export function ContrastNote({ colors }: { colors: Brand['colors'] }) {
  const issues = contrastIssues(colors);
  if (!issues.length) return <p data-testid="brand-contrast-ok" className="flex items-center gap-1.5 text-[13px] text-[#4A4E55]"><Check size={14} aria-hidden /> Every colour pair is easy to read.</p>;
  return (
    <ul data-testid="brand-contrast-issues" aria-label="Colour pairs that are hard to read" className="space-y-1 rounded-[12px] bg-[#FFF6E5] p-2.5 text-[13px] text-[#5C4100]">
      {issues.map((i) => <li key={i.label} className="flex items-center gap-1.5"><AlertTriangle size={14} aria-hidden /> {i.label}: {i.ratio}:1, needs {i.min}:1</li>)}
    </ul>
  );
}

/** Default badge, Make default, and the read-only line for people who use the kit but cannot change it. */
export function KitStatus({ brand, onMakeDefault }: { brand: Brand; onMakeDefault: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {brand.isDefault
        ? <span data-testid="brand-default" className="inline-flex items-center gap-1 rounded-full bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-semibold"><Star size={12} aria-hidden /> Workspace default</span>
        : !brand.pack && brand.canEdit && <button type="button" data-testid="brand-make-default" onClick={onMakeDefault} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><Star size={14} aria-hidden /> Make workspace default</button>}
      {brand.isDefault && <span className="text-[13px] text-[#6B6F76]">New setups, clip captions, end cards, audiograms and webinar pages use it.</span>}
      {brand.canEdit === false && <span data-testid="brand-read-only" className={CHIP}>Only owners and admins can change this kit</span>}
    </div>
  );
}

export function DarkLogo({ draft, patch }: { draft: Brand; patch: (p: Partial<Brand>) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {draft.logoDark
        // eslint-disable-next-line @next/next/no-img-element -- the creator's own uploaded file
        ? <img src={assetUrl(draft.logoDark)} alt="Logo for dark backgrounds" className="h-12 max-w-[140px] rounded-[8px] bg-[#121316] object-contain p-1" />
        : <span className="text-[14px] text-[#6B6F76]">No dark version: the main logo is used on dark backgrounds too.</span>}
      <div className="w-44"><FilePick want="image" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" label={draft.logoDark ? 'Replace dark logo' : 'Upload dark logo'} onFiles={(u) => u[0] && patch({ logoDark: u[0] })} /></div>
      {draft.logoDark && <button type="button" onClick={() => patch({ logoDark: '' })} className={`text-[13px] underline ${FOCUS}`}>Remove</button>}
    </div>
  );
}

/** Uploaded fonts: added at once (the server checks the file), removed with the next save. */
export function FontUploads({ draft, patch, onUploaded }: { draft: Brand; patch: (p: Partial<Brand>) => void; onUploaded: (b: Brand) => void }) {
  const [family, setFamily] = useState('');
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' });
  const input = useRef<HTMLInputElement>(null);
  const files = draft.fontFiles ?? [];
  const send = async (file: File | undefined) => {
    if (!file || !draft.id) return;
    setState({ busy: true, error: '' });
    const r = await uploadBrandFont(draft.id, file, family);
    setState({ busy: false, error: r.error ?? '' });
    if (r.brand) { onUploaded(r.brand); setFamily(''); }
    if (input.current) input.current.value = '';
  };
  return (
    <div className="space-y-2">
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.url} className="flex items-center gap-1.5 rounded-full border-[1.5px] border-[#E3E5E8] py-1 pl-3 pr-1.5 text-[14px]" style={{ fontFamily: `'${f.family}', Inter, sans-serif` }}>
              {f.family}
              <button type="button" aria-label={`Remove ${f.family}`} onClick={() => patch({ fontFiles: files.filter((x) => x.url !== f.url) })} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={13} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-[160px] flex-1 text-[13px] text-[#6B6F76]">Font name (optional)
          <input value={family} maxLength={40} onChange={(e) => setFamily(e.target.value)} placeholder="From the file name" className={`${INPUT} mt-1 !py-2`} />
        </label>
        <input ref={input} type="file" accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf" className="sr-only" aria-label="Font file" data-testid="brand-font-file" onChange={(e) => void send(e.target.files?.[0])} />
        <button type="button" disabled={state.busy || !draft.id} onClick={() => input.current?.click()} className={BTN_SECONDARY}><Upload size={15} aria-hidden /> {state.busy ? 'Adding…' : 'Upload a font'}</button>
      </div>
      <p className="text-[12px] text-[#6B6F76]">WOFF2, WOFF, TTF or OTF, up to 2 MB. Only upload fonts your licence lets you use on streams and web pages.</p>
      {state.error && <p role="alert" className="text-[13px] text-[#C42A14]">{state.error}</p>}
    </div>
  );
}

export function VoiceNotes({ draft, patch }: { draft: Brand; patch: (p: Partial<Brand>) => void }) {
  const voice = draft.voice ?? '';
  return (
    <label className="block text-[13px] text-[#6B6F76]">How your brand sounds. Cue’s AI follows this for titles, descriptions, post captions, show notes and reply drafts.
      <textarea data-testid="brand-voice" value={voice} maxLength={1000} rows={4} onChange={(e) => patch({ voice: e.target.value })}
        placeholder="Friendly and direct. Short sentences. Say “episode”, never “content”. No emoji." className={`${INPUT} mt-1 resize-y`} />
      <span className="mt-1 block text-right text-[12px] tabular-nums">{voice.length}/1000</span>
    </label>
  );
}

export const BRAND_H = H;
