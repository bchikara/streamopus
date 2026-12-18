import type { ReactNode } from 'react';
import { tapeFontVars } from '../fonts';
import { SiteFooter, SiteNav } from '../SiteChrome';
import { CHECKBOX, INPUT } from '../ui';

/**
 * The frame of the public trust pages (/report, /dmca, /dmca/counter/<id>):
 * the site's nav and footer around one narrow form, like YouTube's and
 * Vimeo's legal webforms. Legal wording on these pages is a placeholder
 * until counsel signs off (docs/OWNER_ACTIONS.md, "Owner/legal to fill").
 */
export function TrustShell({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <article className="mx-auto max-w-[680px] px-4 pb-24 pt-10 sm:px-6 sm:pt-16">
        <h1 className="font-tape-display text-[clamp(2rem,5vw,3.2rem)] font-medium leading-[1.05] tracking-[-0.02em]">{title}</h1>
        <div className="mt-4 space-y-3 text-[16px] leading-relaxed text-[#2B2E33]">{intro}</div>
        <div className="mt-8">{children}</div>
      </article>
      <SiteFooter />
    </main>
  );
}

/** A placeholder the owner and counsel replace before launch. */
export function LegalPlaceholder({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] border border-[#E3E5E8] bg-[#F6F7F8] px-4 py-3 text-[14px] text-[#4A4E55]"><strong className="text-black">Owner/legal to fill:</strong> {children}</p>;
}

export function Field({ label, hint, invalid, children }: { label: string; hint?: string; invalid?: boolean; children: (props: { className: string; 'aria-invalid': boolean }) => ReactNode }) {
  return (
    <label className="block text-[14px] font-semibold">
      {label}
      {hint && <span className="block text-[13px] font-normal text-[#4A4E55]">{hint}</span>}
      <span className="mt-1 block">{children({ className: `${INPUT} font-normal`, 'aria-invalid': Boolean(invalid) })}</span>
    </label>
  );
}

export function Statement({ checked, onChange, children, invalid }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; invalid?: boolean }) {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-[14px] border-[1.5px] bg-white px-3 py-3 text-[14px] leading-relaxed ${invalid ? 'border-[#C42A14]' : 'border-[#E3E5E8]'}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={`${CHECKBOX} mt-1`} />
      <span>{children}</span>
    </label>
  );
}
