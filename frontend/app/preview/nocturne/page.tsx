'use client';

import { LivingBackground } from '@/components/redesign';

/**
 * DIRECTION C — "Nocturne"
 * Dark done warm & alive. Living WebGL backdrop, but the composition is
 * asymmetric and energetic (left-weighted headline, big glowing prompt,
 * vivid multi-color glow accents) instead of the flat centered cockpit.
 */

const INTENTS = ['go live', 'record a podcast', 'make a reel', 'host a call'];

export default function NocturnePreview() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#0B0A0F] text-white">
      <LivingBackground />
      {/* warm color glows layered over the shader */}
      <div className="pointer-events-none absolute -left-32 top-20 h-[30rem] w-[30rem] rounded-full bg-[#FF6B2C] opacity-25 blur-[140px]" />
      <div className="pointer-events-none absolute right-0 top-1/3 h-[28rem] w-[28rem] rounded-full bg-[#E0457B] opacity-20 blur-[150px]" />
      <div className="pointer-events-none absolute bottom-0 left-1/3 h-[26rem] w-[26rem] rounded-full bg-[#6D5CFF] opacity-20 blur-[150px]" />

      {/* nav */}
      <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-[#FF6B2C] to-[#E0457B] font-display text-base font-extrabold text-white">O</span>
          <span className="font-display text-xl font-bold">Cue</span>
        </div>
        <div className="hidden items-center gap-8 font-sans text-sm text-white/60 md:flex">
          <span>Product</span><span>Pricing</span><span>FAQ</span>
        </div>
        <button className="rounded-full bg-white px-5 py-2.5 font-sans text-sm font-semibold text-[#0B0A0F] transition-transform hover:scale-105">
          Start free
        </button>
      </nav>

      {/* hero — asymmetric, left-weighted */}
      <section className="relative z-10 mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-6 pt-12 pb-24 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 font-sans text-xs uppercase tracking-wider text-white/70 backdrop-blur">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF6B2C]" /> the creative command center
          </div>

          <h1 className="font-display text-6xl font-extrabold leading-[0.92] tracking-tight sm:text-8xl">
            Say it.
            <br />
            <span className="bg-gradient-to-r from-[#FF6B2C] via-[#E0457B] to-[#6D5CFF] bg-clip-text text-transparent">
              Watch it build.
            </span>
          </h1>

          <p className="mt-6 max-w-md font-sans text-lg text-white/65">
            Go live, record studio-quality, and auto-clip to socials — from one prompt.
            Your whole studio, behind a single sentence.
          </p>

          {/* prompt */}
          <div className="mt-9 max-w-lg">
            <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.06] p-2.5 pl-5 shadow-[0_0_60px_-10px_rgba(255,107,44,0.5)] backdrop-blur-xl">
              <span className="text-lg text-[#FF6B2C]">✦</span>
              <input
                placeholder="What do you want to make?"
                className="flex-1 bg-transparent font-sans text-base outline-none placeholder:text-white/40"
              />
              <button className="rounded-xl bg-gradient-to-r from-[#FF6B2C] to-[#E0457B] px-5 py-2.5 font-sans text-sm font-semibold text-white transition-transform hover:scale-105">
                Create →
              </button>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {INTENTS.map((i) => (
                <button key={i} className="rounded-full border border-white/12 bg-white/[0.04] px-4 py-1.5 font-sans text-sm text-white/65 transition-all hover:border-[#FF6B2C]/50 hover:text-white">
                  {i}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* right: stacked glowing product cards */}
        <div className="relative hidden lg:block">
          {[
            { t: 'LIVE', s: 'streaming to 4 platforms', g: 'from-[#FF6B2C]/20', top: 'top-0', rot: '-rotate-3' },
            { t: 'REC · 4K', s: 'studio capture', g: 'from-[#E0457B]/20', top: 'top-28', rot: 'rotate-2' },
            { t: 'CLIPS', s: '3 reels ready', g: 'from-[#6D5CFF]/20', top: 'top-56', rot: '-rotate-1' },
          ].map((c) => (
            <div
              key={c.t}
              className={`absolute right-0 ${c.top} ${c.rot} w-72 rounded-2xl border border-white/12 bg-gradient-to-b ${c.g} to-white/[0.02] p-5 backdrop-blur-xl shadow-2xl`}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-bold tracking-wide">{c.t}</span>
                <span className="h-2 w-2 rounded-full bg-[#FF6B2C]" />
              </div>
              <div className="mt-2 font-sans text-xs text-white/55">{c.s}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
