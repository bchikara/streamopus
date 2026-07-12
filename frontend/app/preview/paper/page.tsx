'use client';

import { PaperBackground } from '@/components/paper/PaperBackground';

/**
 * DIRECTION — "Paper"
 * Warm paper + ink, light, editorial, refined. Living-but-calm layered
 * background. ONE restrained warm accent (clay #B5562F). No neon, no glow.
 */

const CLAY = '#B5562F';
const INK = '#1C1714';
const INTENTS = ['go live', 'record a podcast', 'make a reel', 'host a call'];

export default function PaperPreview() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#F5EFE3]" style={{ color: INK }}>
      <PaperBackground />

      {/* nav */}
      <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg font-display text-base font-extrabold text-[#F5EFE3]" style={{ background: INK }}>O</span>
          <span className="font-display text-xl font-bold tracking-tight">Cue</span>
        </div>
        <div className="hidden items-center gap-9 font-sans text-sm text-[#1C1714]/65 md:flex">
          <span className="transition-colors hover:text-[#1C1714]">Product</span>
          <span className="transition-colors hover:text-[#1C1714]">Pricing</span>
          <span className="transition-colors hover:text-[#1C1714]">Journal</span>
        </div>
        <button
          className="rounded-full px-5 py-2.5 font-sans text-sm font-semibold text-[#F5EFE3] transition-transform hover:scale-[1.03]"
          style={{ background: INK }}
        >
          Start free
        </button>
      </nav>

      {/* hero */}
      <section className="relative z-10 mx-auto max-w-4xl px-6 pt-20 pb-28 text-center">
        <div
          className="mb-7 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-sans text-xs uppercase tracking-[0.18em]"
          style={{ borderColor: `${CLAY}33`, color: CLAY, background: '#FFFFFF55' }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: CLAY }} />
          the creative studio
        </div>

        <h1 className="font-display text-[clamp(3.2rem,9vw,6.5rem)] font-extrabold leading-[0.94] tracking-[-0.02em]">
          Say it.
          <br />
          Watch it <span style={{ color: CLAY }}>build.</span>
        </h1>

        <p className="mx-auto mt-7 max-w-lg font-sans text-lg leading-relaxed text-[#1C1714]/70">
          Go live, record in studio quality, and turn it into clips — from one prompt.
          Your whole studio, behind a single sentence.
        </p>

        {/* prompt — clean, bordered, no glow */}
        <div className="mx-auto mt-10 max-w-xl">
          <div
            className="flex items-center gap-3 rounded-2xl border bg-white/70 p-2 pl-5 backdrop-blur-md"
            style={{ borderColor: '#1C171420' }}
          >
            <span style={{ color: CLAY }}>✦</span>
            <input
              placeholder="What do you want to make?"
              className="flex-1 bg-transparent font-sans text-base outline-none placeholder:text-[#1C1714]/40"
            />
            <button
              className="rounded-xl px-5 py-2.5 font-sans text-sm font-semibold text-[#F5EFE3] transition-transform hover:scale-[1.03]"
              style={{ background: CLAY }}
            >
              Create →
            </button>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {INTENTS.map((i) => (
              <button
                key={i}
                className="rounded-full border bg-white/40 px-4 py-1.5 font-sans text-sm text-[#1C1714]/65 transition-all hover:text-[#1C1714]"
                style={{ borderColor: '#1C171418' }}
              >
                {i}
              </button>
            ))}
          </div>
        </div>

        {/* capability index — editorial contents row, no cards/glow */}
        <div className="mx-auto mt-20 max-w-3xl">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border md:grid-cols-4" style={{ borderColor: '#1C171418', background: '#1C171410' }}>
            {[
              { n: '01', t: 'Live' },
              { n: '02', t: 'Record' },
              { n: '03', t: 'Edit' },
              { n: '04', t: 'Clip' },
            ].map((x) => (
              <div key={x.n} className="bg-[#F5EFE3]/70 p-5 text-left backdrop-blur-sm">
                <div className="font-sans text-xs" style={{ color: CLAY }}>{x.n}</div>
                <div className="mt-1.5 font-display text-lg font-bold">{x.t}</div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
