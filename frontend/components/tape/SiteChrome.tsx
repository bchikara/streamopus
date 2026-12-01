import Link from 'next/link';

/** Landing nav and footer: quiet on purpose, the tape is the loud part. */

const NAV = [
  { label: 'Studio', href: '/#studio' },
  { label: 'Live', href: '/#live' },
  { label: 'AI', href: '/#engine' },
  { label: 'Clips', href: '/#clips' },
  { label: 'Pricing', href: '/pricing' },
] as const;

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-tape-display text-[22px] font-semibold tracking-[-0.03em] ${className}`}>
      <span aria-hidden className="h-[9px] w-[9px] rounded-full bg-[#FF3B1F]" />
      Cue
    </span>
  );
}

export function SiteNav() {
  return (
    <header className="mx-auto flex max-w-[1440px] items-center justify-between px-5 py-7 sm:px-8 sm:py-9 lg:px-12">
      <Link href="/" aria-label="Cue home" className={`rounded ${FOCUS}`}>
        <Wordmark className="!text-[24px] sm:!text-[28px]" />
      </Link>
      <nav aria-label="Main" className="hidden items-center gap-12 text-[16px] text-[#4A4E55] md:flex">
        {NAV.map((n) => (
          <a key={n.label} href={n.href} className={`rounded transition-colors hover:text-black ${FOCUS}`}>{n.label}</a>
        ))}
      </nav>
      <div className="flex items-center gap-7 text-[15px] sm:text-[16px]">
        <Link href="/signin" className={`hidden rounded text-[#4A4E55] transition-colors hover:text-black sm:block ${FOCUS}`}>Sign in</Link>
        <Link href="/signup" className={`rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 font-semibold text-black sm:px-6 sm:py-3 shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
          Start free
        </Link>
      </div>
    </header>
  );
}

const FOOTER_COLUMNS = [
  { title: 'Product', links: [{ label: 'Studio', href: '/#studio' }, { label: 'AI', href: '/#engine' }, { label: 'Clips', href: '/#clips' }, { label: 'Pricing', href: '/pricing' }] },
  { title: 'Company', links: [{ label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }, { label: 'Status', href: '/status' }] },
  { title: 'Legal', links: [{ label: 'Privacy', href: '/privacy' }, { label: 'Terms', href: '/terms' }, { label: 'Cookies', href: '/cookies' }] },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t border-[#E3E5E8] bg-[#F6F7F8]">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-5 py-24 sm:px-8 sm:py-32 lg:px-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-20">
        <div>
          <Wordmark className="!text-[28px] sm:!text-[34px]" />
          <p className="mt-5 max-w-[36ch] text-[17px] [text-wrap:balance] leading-relaxed text-[#4A4E55]">
            The recording studio that does the cutting too.
          </p>
          <Link href="/signup" className={`mt-8 inline-block rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 text-[16px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
            Start free
          </Link>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-10 sm:grid-cols-3">
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title}>
              <p className="text-[15px] font-semibold">{col.title}</p>
              <ul className="mt-4 space-y-3 text-[16px] text-[#4A4E55]">
                {col.links.map((l) => (
                  <li key={l.label}><Link href={l.href} className={`rounded hover:text-black ${FOCUS}`}>{l.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-wrap justify-between gap-2 border-t border-[#E3E5E8] px-5 py-8 text-[14px] text-[#6B6F76] sm:px-8 lg:px-12">
        <span>&copy; {new Date().getFullYear()} Cue</span>
        <span>
          Demo footage from Mixkit, used under its free licence. Gameplay: SuperTux by the SuperTux Development Team,
          video by Dexxor via{' '}
          <a href="https://commons.wikimedia.org/wiki/File:SuperTux_Frosted_Fields_speedrun.webm" className={`underline underline-offset-2 hover:text-black ${FOCUS}`}>Wikimedia Commons</a>, GPLv3.
        </span>
      </div>
    </footer>
  );
}
