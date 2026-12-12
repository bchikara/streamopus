'use client';

import { useEffect, useRef, useState } from 'react';
import { ImageUp, Loader2 } from 'lucide-react';
import { saveWhiteLabel, type Branding } from '@/lib/whiteLabel/api';
import { listBrands } from '../../setups/api';
import type { Brand } from '@/lib/stage/brand';
import { uploadPicture } from '../../webinar/pageApi';
import { apiUrl } from '../../webinar/api';
import { Group, Row, Switch } from '../parts';
import { BTN_SECONDARY, INPUT } from '../../ui';
import type { BrandingActions } from './WhiteLabelSection';

/**
 * White label: one switch (Vimeo's "hide the Vimeo logo", Livestorm's
 * "remove Livestorm branding"), then where the look comes from. Logo and
 * colours are the brand kit's (one place to keep them), the tab icon and the
 * name emails come from are set here. What it changes is listed under the
 * switch, so nobody has to guess which surfaces follow.
 */

function useKits(): Brand[] {
  const [kits, setKits] = useState<Brand[]>([]);
  useEffect(() => { let live = true; void listBrands().then((b) => { if (live) setKits(b.filter((k) => !k.pack)); }).catch(() => undefined); return () => { live = false; }; }, []);
  return kits;
}

function IconPicker({ s, a, locked }: { s: Branding; a: BrandingActions; locked: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true); setNote('');
    const r = await uploadPicture(file);
    setUploading(false);
    if ('error' in r) { setNote(r.error); return; }
    await a.act(() => saveWhiteLabel(a.ws, { favicon: r.url }));
  };
  const icon = s.whiteLabel.favicon;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {icon
        // eslint-disable-next-line @next/next/no-img-element -- the workspace's own upload from the API
        ? <img src={apiUrl(icon)} alt="Tab icon" className="h-10 w-10 rounded-[8px] border-[1.5px] border-black object-cover" />
        : <span className="text-[14px] text-[#4A4E55]">The brand kit&apos;s logo</span>}
      <input ref={input} type="file" accept="image/png,image/webp,image/jpeg" className="sr-only" aria-label="Upload a tab icon" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" className={BTN_SECONDARY} disabled={locked || a.busy || uploading} onClick={() => input.current?.click()}>
        {uploading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ImageUp size={14} aria-hidden />} Upload
      </button>
      {icon && <button type="button" className={BTN_SECONDARY} disabled={locked || a.busy} onClick={() => void a.act(() => saveWhiteLabel(a.ws, { favicon: '' }))}>Use the logo</button>}
      {note && <p role="alert" className="w-full text-[13px] text-black">{note}</p>}
    </div>
  );
}

function SenderName({ s, a, locked }: { s: Branding; a: BrandingActions; locked: boolean }) {
  const [name, setName] = useState(s.whiteLabel.senderName);
  useEffect(() => setName(s.whiteLabel.senderName), [s.whiteLabel.senderName]);
  const changed = name.trim() !== s.whiteLabel.senderName;
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void a.act(() => saveWhiteLabel(a.ws, { senderName: name })); }}>
      <input className={`${INPUT} max-w-[260px]`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Your brand kit's name" aria-label="Email sender name" disabled={locked} data-testid="white-label-sender" />
      {changed && <button type="submit" className={BTN_SECONDARY} disabled={locked || a.busy}>Save</button>}
    </form>
  );
}

export function WhiteLabelCard({ s, a }: { s: Branding; a: BrandingActions }) {
  const kits = useKits();
  const locked = !s.onPlan;
  const on = s.whiteLabel.on;
  return (
    <Group title="White label">
      <Row title="Remove Cue branding" hint="Registration, watch, replay, tip and member pages, the embed, emails to viewers, podcast notes and the end card on exports show your brand, never Cue's.">
        <Switch label="Remove Cue branding" on={on} disabled={a.busy || (locked && !on)} onChange={(v) => void a.act(() => saveWhiteLabel(a.ws, { on: v }))} />
      </Row>
      <Row title="Brand kit" hint="Logo, colours and fonts come from this kit. Change them in Setups > Brand.">
        <select className={`${INPUT} max-w-[260px]`} aria-label="Brand kit" disabled={locked || a.busy} value={s.whiteLabel.brandId ?? ''}
          onChange={(e) => void a.act(() => saveWhiteLabel(a.ws, { brandId: e.target.value || null }))}>
          <option value="">The workspace&apos;s default kit</option>
          {kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </Row>
      <Row title="Tab icon" hint="Shown in the browser tab on your pages. A square PNG works best."><IconPicker s={s} a={a} locked={locked} /></Row>
      <Row title="Email sender name" hint="Viewers' emails come from this name. The address stays Cue's sending address."><SenderName s={s} a={a} locked={locked} /></Row>
    </Group>
  );
}
