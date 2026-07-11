'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

/** Cockpit-style top nav — hairline glass, scarce-orange CTA, condenses on scroll. */
const LINKS = [
  { label: 'Product', href: '#capabilities' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'FAQ', href: '#faq' },
];

export function RedesignNav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-500 ease-cockpit ${
        scrolled ? 'py-2' : 'py-4'
      }`}
    >
      <nav
        className={`mx-auto flex max-w-6xl items-center justify-between rounded-2xl px-4 py-2.5 transition-all duration-500 ease-cockpit ${
          scrolled
            ? 'border border-white/10 bg-ink-900/70 backdrop-blur-xl'
            : 'border border-transparent'
        } mx-4 sm:mx-auto`}
      >
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-flame-500 font-display text-sm font-extrabold text-ink-950">
            O
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-ink-100">
            StreamOpus
          </span>
        </Link>

        <div className="hidden items-center gap-7 md:flex">
          {LINKS.map((l) => (
            <a
              key={l.label}
              href={l.href}
              className="font-cockpit text-[13px] text-ink-200 transition-colors hover:text-ink-100"
            >
              {l.label}
            </a>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/signin"
            className="hidden font-cockpit text-[13px] text-ink-200 transition-colors hover:text-ink-100 sm:block"
          >
            Sign in
          </Link>
          <Link
            href="/signup"
            className="rounded-lg border border-flame-500/40 bg-flame-500/10 px-3.5 py-1.5 font-cockpit text-[13px] font-medium text-flame-400 transition-colors hover:bg-flame-500/20"
          >
            Start free
          </Link>
        </div>
      </nav>
    </header>
  );
}
