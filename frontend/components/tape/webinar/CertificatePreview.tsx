'use client';

import type { CSSProperties } from 'react';
import { apiUrl, logoUrl, type PageBrand } from './api';
import { fillPlaceholders, type CertificateDesign, type Fill } from './certApi';

/**
 * A live HTML mirror of the certificate PDF (backend services/certificatePdf.ts),
 * so the host sees each change as they type (Canva and Accredible's designer:
 * the form beside a preview that updates at once; the exact PDF is one press
 * away). Positions and sizes are the PDF's points scaled to the box width with
 * container units, so the layout matches the file closely.
 */

const PAPER = { a4: { w: 841.89, h: 595.28 }, letter: { w: 792, h: 612 } } as const;

function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#000';
  const lin = (i: number) => { const c = parseInt(m[1].slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4) > 0.179 ? '#000' : '#fff';
}

export interface PreviewProps { design: CertificateDesign; brand: PageBrand; fill: Fill; code: string }

function Signature({ design, pt, left, top, center }: { design: CertificateDesign; pt: (v: number) => string; left: number; top: number; center: boolean }) {
  if (!design.signName && !design.signTitle && !design.signImage) return null;
  const box: CSSProperties = { position: 'absolute', left: pt(left), top: pt(top - 58), width: pt(200), textAlign: center ? 'center' : 'left' };
  return (
    <div style={box}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the host's uploaded signature from the API */}
      <div style={{ height: pt(52) }}>{design.signImage && <img src={apiUrl(design.signImage)} alt="" style={{ height: '100%', width: '100%', objectFit: 'contain' }} />}</div>
      <div style={{ borderTop: '1px solid #000', marginTop: pt(6), paddingTop: pt(4) }}>
        <p style={{ fontSize: pt(12), fontWeight: 700 }}>{design.signName}</p>
        <p style={{ fontSize: pt(11), color: '#4A4E55' }}>{design.signTitle}</p>
      </div>
    </div>
  );
}

function Footer({ pt, left, right, top, code, issuer }: { pt: (v: number) => string; left: number; right: number; top: number; code: string; issuer: string }) {
  return (
    <>
      <p style={{ position: 'absolute', left: pt(left), top: pt(top - 8), fontSize: pt(9), color: '#4A4E55' }}>Issued by {issuer}</p>
      <p style={{ position: 'absolute', right: pt(right), top: pt(top - 20), fontSize: pt(9), fontWeight: 700, textAlign: 'right' }}>Certificate {code}</p>
      <p style={{ position: 'absolute', right: pt(right), top: pt(top - 7), fontSize: pt(8), color: '#4A4E55', textAlign: 'right' }}>Verify at /certificate/{code}</p>
    </>
  );
}

function Classic({ design, brand, fill, code, pt, h, w, issuer }: PreviewProps & { pt: (v: number) => string; h: number; w: number; issuer: string }) {
  return (
    <>
      <div style={{ position: 'absolute', inset: pt(16), border: `${pt(8)} solid ${brand.accent}` }} />
      <div style={{ position: 'absolute', inset: pt(34), border: '1px solid #000' }} />
      {/* eslint-disable-next-line @next/next/no-img-element -- brand logo from the API */}
      {brand.logo && <img src={logoUrl(brand.logo)} alt="" style={{ position: 'absolute', left: pt(w / 2 - 80), top: pt(56), width: pt(160), height: pt(48), objectFit: 'contain' }} />}
      <div style={{ position: 'absolute', left: pt(80), right: pt(80), top: pt(118), textAlign: 'center' }}>
        <p style={{ fontSize: pt(34), fontWeight: 700, lineHeight: 1.1 }}>{design.title}</p>
        <p style={{ fontSize: pt(13), fontStyle: 'italic', color: '#4A4E55', marginTop: pt(16) }}>Presented to</p>
        <p style={{ fontSize: pt(40), fontWeight: 700, lineHeight: 1.15, marginTop: pt(10) }}>{fill.name}</p>
        <div style={{ height: pt(2), width: pt(340), margin: `${pt(4)} auto 0`, background: brand.accent }} />
        <p style={{ fontSize: pt(14), lineHeight: 1.4, marginTop: pt(18), padding: `0 ${pt(30)}`, whiteSpace: 'pre-line' }}>{fillPlaceholders(design.body, fill)}</p>
      </div>
      <Signature design={design} pt={pt} left={w / 2 - 100} top={h - 118} center />
      <Footer pt={pt} left={52} right={52} top={h - 50} code={code} issuer={issuer} />
    </>
  );
}

function Modern({ design, brand, fill, code, pt, h, w, issuer }: PreviewProps & { pt: (v: number) => string; h: number; w: number; issuer: string }) {
  const band = Math.round(w * 0.24);
  const ink = inkOn(brand.accent);
  return (
    <>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pt(band), background: brand.accent }} />
      {/* eslint-disable-next-line @next/next/no-img-element -- brand logo from the API */}
      {brand.logo && <div style={{ position: 'absolute', left: pt(24), top: pt(32), width: pt(band - 48), height: pt(70), background: '#fff', padding: pt(6) }}><img src={logoUrl(brand.logo)} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} /></div>}
      <p style={{ position: 'absolute', left: pt(28), top: pt(h - 76), fontSize: pt(11), fontWeight: 700, color: ink }}>ATTENDANCE</p>
      <p style={{ position: 'absolute', left: pt(28), top: pt(h - 58), fontSize: pt(10), color: ink }}>{fill.date}</p>
      <div style={{ position: 'absolute', left: pt(band + 48), right: pt(48), top: pt(76) }}>
        <p style={{ fontSize: pt(30), fontWeight: 700, lineHeight: 1.1 }}>{design.title}</p>
        <div style={{ height: pt(5), width: pt(56), background: '#000', marginTop: pt(10) }} />
        <p style={{ fontSize: pt(13), color: '#4A4E55', marginTop: pt(36) }}>This is presented to</p>
        <p style={{ fontSize: pt(44), fontWeight: 700, lineHeight: 1.1, marginTop: pt(8) }}>{fill.name}</p>
        <p style={{ fontSize: pt(14), lineHeight: 1.4, marginTop: pt(18), whiteSpace: 'pre-line' }}>{fillPlaceholders(design.body, fill)}</p>
      </div>
      <Signature design={design} pt={pt} left={band + 48} top={h - 118} center={false} />
      <Footer pt={pt} left={band + 48} right={48} top={h - 50} code={code} issuer={issuer} />
    </>
  );
}

export function CertificatePreview({ issuer, ...p }: PreviewProps & { issuer: string }) {
  const { w, h } = PAPER[p.design.paper] ?? PAPER.a4;
  const pt = (v: number) => `${(v * 100) / w}cqw`;
  return (
    <div aria-label="Certificate preview" role="img" className="overflow-hidden rounded-[12px] border-[1.5px] border-black bg-white font-sans text-black shadow-[0_4px_0_0_#000]"
      style={{ containerType: 'inline-size', aspectRatio: `${w} / ${h}`, position: 'relative', fontFamily: 'Helvetica, Arial, sans-serif' }}>
      {p.design.layout === 'modern' ? <Modern {...p} pt={pt} w={w} h={h} issuer={issuer} /> : <Classic {...p} pt={pt} w={w} h={h} issuer={issuer} />}
    </div>
  );
}
