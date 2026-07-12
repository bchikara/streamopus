'use client';

/**
 * DIRECTION B — "Editorial"
 * Light, refined, magazine-grade. Massive serif display, generous whitespace,
 * hairline rules, restrained palette (paper + ink + a single ink-red accent).
 * Premium and intentional — luxury/editorial energy, the calm "this is easy".
 */

export default function EditorialPreview() {
  return (
    <main className="min-h-screen bg-[#F4F1EA] text-[#16130F]">
      {/* nav */}
      <nav className="mx-auto flex max-w-5xl items-center justify-between border-b border-[#16130F]/15 px-6 py-5">
        <span className="font-display text-xl font-bold tracking-tight">Cue</span>
        <div className="hidden gap-10 font-display text-sm md:flex">
          <span>Product</span><span>Pricing</span><span>Journal</span>
        </div>
        <button className="font-display text-sm underline underline-offset-4 hover:text-[#C0392B]">
          Start free
        </button>
      </nav>

      {/* hero */}
      <section className="mx-auto max-w-5xl px-6 pt-20 pb-10">
        <div className="mb-8 font-display text-xs uppercase tracking-[0.3em] text-[#16130F]/50">
          The creative studio · est. 2026
        </div>

        <h1 className="font-display text-[clamp(3rem,9vw,7rem)] font-medium leading-[0.92] tracking-[-0.02em]">
          Say it.
          <br />
          Watch it <span className="italic text-[#C0392B]">build.</span>
        </h1>

        <div className="mt-12 grid grid-cols-1 gap-10 border-t border-[#16130F]/15 pt-10 md:grid-cols-[1.4fr_1fr]">
          <p className="font-display text-2xl font-light leading-snug">
            One studio to go live, record in pristine quality, edit by transcript, and
            turn it all into clips. The entire workflow — behind a single sentence.
          </p>
          <div className="flex flex-col justify-between">
            <p className="font-sans text-sm leading-relaxed text-[#16130F]/60">
              No more juggling a shelf of apps. Express what you want, and the studio
              assembles itself around you.
            </p>
            {/* the prompt, editorial-styled */}
            <div className="mt-6 border-b border-[#16130F] pb-2">
              <div className="flex items-center justify-between">
                <input
                  placeholder="What do you want to make?"
                  className="flex-1 bg-transparent font-display text-lg italic outline-none placeholder:text-[#16130F]/35"
                />
                <button className="font-display text-lg text-[#C0392B]">→</button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-sans text-xs text-[#16130F]/50">
              <span>go live</span>·<span>record</span>·<span>make a reel</span>·<span>host a call</span>
            </div>
          </div>
        </div>
      </section>

      {/* index row — magazine "contents" */}
      <section className="mx-auto max-w-5xl px-6 py-16">
        <div className="grid grid-cols-1 divide-y divide-[#16130F]/15 border-y border-[#16130F]/15 md:grid-cols-4 md:divide-x md:divide-y-0">
          {[
            { n: '01', t: 'Live', d: 'Stream everywhere at once' },
            { n: '02', t: 'Record', d: 'Studio quality, local capture' },
            { n: '03', t: 'Edit', d: 'Edit video like a document' },
            { n: '04', t: 'Clip', d: 'Auto reels for social' },
          ].map((x) => (
            <div key={x.n} className="px-0 py-6 md:px-6">
              <div className="font-display text-xs text-[#C0392B]">{x.n}</div>
              <div className="mt-2 font-display text-2xl font-medium">{x.t}</div>
              <div className="mt-1 font-sans text-sm text-[#16130F]/55">{x.d}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
