'use client';

/**
 * DIRECTION A — "Aurora"
 * Bright, vibrant, energetic. Light canvas, animated aurora gradient mesh,
 * playful-premium. Display: Clash-style bold grotesque (via Bricolage). The
 * opposite of the dark cockpit — alive through color, not darkness.
 */

const INTENTS = ['go live', 'record a podcast', 'make a reel', 'host a call'];

export default function AuroraPreview() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#FBF7F0] text-[#1A1410]">
      {/* animated aurora mesh */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-[#FF5E3A] opacity-40 blur-[120px] animate-[float_9s_ease-in-out_infinite]" />
        <div className="absolute right-[-10rem] top-10 h-[30rem] w-[30rem] rounded-full bg-[#7C5CFF] opacity-35 blur-[120px] animate-[float_11s_ease-in-out_infinite]" />
        <div className="absolute bottom-[-12rem] left-1/3 h-[36rem] w-[36rem] rounded-full bg-[#22D3A7] opacity-30 blur-[130px] animate-[float_13s_ease-in-out_infinite]" />
        <div className="absolute right-1/4 bottom-0 h-[24rem] w-[24rem] rounded-full bg-[#FFC93C] opacity-40 blur-[110px] animate-[float_10s_ease-in-out_infinite]" />
      </div>

      {/* nav */}
      <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#1A1410] font-display text-base font-extrabold text-[#FBF7F0]">O</span>
          <span className="font-display text-xl font-bold">Cue</span>
        </div>
        <div className="hidden items-center gap-8 font-sans text-sm font-medium text-[#1A1410]/70 md:flex">
          <span>Product</span><span>Pricing</span><span>FAQ</span>
        </div>
        <button className="rounded-full bg-[#1A1410] px-5 py-2.5 font-sans text-sm font-semibold text-[#FBF7F0] transition-transform hover:scale-105">
          Start free
        </button>
      </nav>

      {/* hero */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 pt-16 pb-24 text-center">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#1A1410]/10 bg-white/60 px-4 py-1.5 font-sans text-xs font-semibold uppercase tracking-wider backdrop-blur">
          <span className="h-2 w-2 rounded-full bg-[#FF5E3A]" /> one app · everything you make
        </div>

        <h1 className="font-display text-6xl font-extrabold leading-[0.95] tracking-tight sm:text-8xl">
          Say it.
          <br />
          <span className="bg-gradient-to-r from-[#FF5E3A] via-[#7C5CFF] to-[#22D3A7] bg-clip-text text-transparent">
            Watch it build.
          </span>
        </h1>

        <p className="mx-auto mt-6 max-w-xl font-sans text-lg text-[#1A1410]/70">
          Go live, record in studio quality, and turn it into clips — from one prompt.
          The whole studio, behind a single sentence.
        </p>

        {/* prompt */}
        <div className="mx-auto mt-10 max-w-2xl">
          <div className="flex items-center gap-3 rounded-2xl border border-[#1A1410]/12 bg-white/80 p-2.5 pl-5 shadow-[0_20px_60px_-20px_rgba(124,92,255,0.4)] backdrop-blur-xl">
            <span className="text-xl">✨</span>
            <input
              placeholder="What do you want to make?"
              className="flex-1 bg-transparent font-sans text-base outline-none placeholder:text-[#1A1410]/40"
            />
            <button className="rounded-xl bg-gradient-to-r from-[#FF5E3A] to-[#7C5CFF] px-5 py-2.5 font-sans text-sm font-semibold text-white transition-transform hover:scale-105">
              Create →
            </button>
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {INTENTS.map((i) => (
              <button key={i} className="rounded-full border border-[#1A1410]/12 bg-white/60 px-4 py-2 font-sans text-sm font-medium text-[#1A1410]/70 transition-all hover:border-[#7C5CFF]/40 hover:text-[#1A1410]">
                {i}
              </button>
            ))}
          </div>
        </div>

        {/* floating product cards */}
        <div className="mt-20 grid grid-cols-1 gap-5 sm:grid-cols-3">
          {[
            { t: 'Go Live', e: '🔴', c: 'from-[#FF5E3A]/15 to-[#FF5E3A]/5' },
            { t: 'Record', e: '🎙️', c: 'from-[#7C5CFF]/15 to-[#7C5CFF]/5' },
            { t: 'Auto-clips', e: '✂️', c: 'from-[#22D3A7]/15 to-[#22D3A7]/5' },
          ].map((card, i) => (
            <div
              key={card.t}
              className={`rounded-3xl border border-white/60 bg-gradient-to-b ${card.c} p-6 text-left shadow-[0_30px_80px_-40px_rgba(0,0,0,0.3)] backdrop-blur-xl`}
              style={{ transform: `rotate(${i === 1 ? 0 : i === 0 ? -2 : 2}deg)` }}
            >
              <div className="text-3xl">{card.e}</div>
              <div className="mt-4 font-display text-xl font-bold">{card.t}</div>
              <div className="mt-1 font-sans text-sm text-[#1A1410]/60">one window, the whole studio</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
