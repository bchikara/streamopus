import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { LEGAL_UPDATED } from './site';

/**
 * Shared shell for Privacy, Terms and Cookies. Pattern from Stripe and
 * Linear legal pages: a plain-language summary first, a sticky list of
 * sections on the side, short numbered sections with anchors so support can
 * link to the exact paragraph. The draft notice stays until a lawyer signs off.
 */

export interface LegalSection { id: string; title: string; body: React.ReactNode }

export function LegalPage({ title, summary, sections }: { title: string; summary: React.ReactNode; sections: readonly LegalSection[] }) {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <article className="mx-auto max-w-[1280px] px-5 pb-28 pt-12 sm:px-8 sm:pt-20">
        <header className="max-w-[760px]">
          <h1 className="font-tape-display text-[clamp(2.4rem,5vw,4.2rem)] font-medium leading-[1] tracking-[-0.03em]">{title}</h1>
          <p className="mt-4 text-[15px] text-[#6B6F76]">Last updated {LEGAL_UPDATED}</p>
          <p className="mt-6 rounded-[14px] border border-[#E3E5E8] bg-[#F6F7F8] px-4 py-3 text-[15px] leading-relaxed text-[#4A4E55]">
            <strong className="text-black">DRAFT, pending legal review.</strong> This page describes how Cue works today in plain language. It has not been checked by a lawyer and the final version may change before launch.
          </p>
          <div className="mt-8 rounded-[18px] bg-[#C7F000] p-6 text-[17px] leading-relaxed">
            <p className="font-semibold">The short version</p>
            <div className="mt-2">{summary}</div>
          </div>
        </header>
        <div className="mt-16 grid gap-12 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-20">
          <nav aria-label="Sections" className="hidden lg:block">
            <ol className="sticky top-8 space-y-2.5 text-[15px] text-[#4A4E55]">
              {sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="rounded hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black">
                    <span className="tabular-nums text-[#6B6F76]">{i + 1}.</span> {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="max-w-[720px] space-y-12">
            {sections.map((s, i) => (
              <section key={s.id} id={s.id} className="scroll-mt-8">
                <h2 className="text-[24px] font-medium leading-snug tracking-[-0.01em]">
                  <span className="tabular-nums text-[#6B6F76]">{i + 1}.</span> {s.title}
                </h2>
                <div className="mt-3 space-y-3 text-[17px] leading-relaxed text-[#33363B] [&_a]:underline [&_a]:decoration-[#C7F000] [&_a]:decoration-[3px] [&_a]:underline-offset-4 [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
                  {s.body}
                </div>
              </section>
            ))}
          </div>
        </div>
      </article>
      <SiteFooter />
    </main>
  );
}
