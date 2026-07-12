'use client';

import { StudioMock, LiveMock, EditorMock, type MockTheme } from './ProductMockups';

/**
 * Cue — creator-platform landing, built to the research spec:
 *  - warm paper + ink + ONE clay accent (no neon, no rainbow)
 *  - Fraunces display serif (weight <=600, -0.02em tracking) + Figtree body
 *  - 4-step neutral ramp, 1px hairline product frames + soft glow
 *  - 128/96 section rhythm, 1120 container, single repeated CTA
 *  - structure: nav -> hero -> social proof -> product -> 3 feature rows ->
 *    testimonial -> pricing -> CTA band -> footer
 */

export interface LandingTheme extends MockTheme {
  pageBg: string; surfaceAlt: string; ink: string; muted: string;
  hairline: string; accent: string; accentHover: string;
}

const FEATURES: { tag: string; title: string; body: string; mock: 'studio' | 'live' | 'editor'; flip: boolean }[] = [
  { tag: 'RECORD', mock: 'studio', flip: false, title: 'Record like a studio.', body: 'Every guest is captured locally in up to 4K — crisp, separate tracks, never cloud-compressed. Hit record and forget the tech.' },
  { tag: 'GO LIVE', mock: 'live', flip: true, title: 'Go live everywhere, at once.', body: 'Stream to YouTube, Twitch, X and more from one place. Clips of your best moments save themselves while you’re live.' },
  { tag: 'EDIT', mock: 'editor', flip: false, title: 'Edit by editing the words.', body: 'Trim the video by trimming the transcript. Drag, cut, done — editing for people who’d rather be creating.' },
];

const TRUST = ['Podcasts', 'Interviews', 'Webinars', 'Live shows', 'Courses'];
const LOGOS = ['Acme FM', 'Northwind', 'Studio 9', 'The Daily', 'Loophole', 'Verve'];

const TIERS = [
  { name: 'Free', price: '$0', blurb: 'Try the whole studio', features: ['720p · 30 min', '1 platform', 'Basic editing'], cta: 'Start free', popular: false },
  { name: 'Creator', price: '$29', blurb: 'For serious creators', features: ['1080p · unlimited', '3 platforms', 'Full editing', 'No watermark'], cta: 'Start Creator', popular: true },
  { name: 'Pro', price: '$79', blurb: 'For pros & teams', features: ['4K · multi-cam', '10+ platforms', 'Real-time translation', '500GB'], cta: 'Start Pro', popular: false },
];

export function LandingTemplate({ t }: { t: LandingTheme }) {
  const Mock = ({ kind }: { kind: 'studio' | 'live' | 'editor' }) =>
    kind === 'studio' ? <StudioMock t={t} /> : kind === 'live' ? <LiveMock t={t} /> : <EditorMock t={t} />;

  // shared text styles per research (display tight + serif; body humanist)
  const display = 'font-display font-medium tracking-[-0.02em]';
  const eyebrow = 'font-cockpit text-[13px] font-medium uppercase tracking-[0.08em]';

  return (
    <main className="font-body" style={{ background: t.pageBg, color: t.ink }}>
      {/* NAV */}
      <nav className="sticky top-0 z-50" style={{ background: `${t.pageBg}E6`, backdropFilter: 'blur(12px)', borderBottom: `1px solid ${t.hairline}` }}>
        <div className="mx-auto flex max-w-[1120px] items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className={`grid h-8 w-8 place-items-center rounded-lg ${display} text-base`} style={{ background: t.ink, color: t.pageBg }}>C</span>
            <span className={`${display} text-xl`}>Cue</span>
          </div>
          <div className="hidden items-center gap-9 text-sm md:flex" style={{ color: t.muted }}>
            <span>Product</span><span>Creators</span><span>Pricing</span><span>Download</span>
          </div>
          <button className="rounded-full px-5 py-2 text-sm font-medium transition-transform hover:scale-[1.02]" style={{ background: t.accent, color: '#fff' }}>
            Start free
          </button>
        </div>
      </nav>

      {/* HERO */}
      <section className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-14 px-6 pb-24 pt-24 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <h1 className={`${display} text-[clamp(2.75rem,6vw,4.5rem)] leading-[1.02]`}>
            One place to make<br /> everything you create.
          </h1>
          <p className="mt-7 max-w-md text-xl leading-relaxed" style={{ color: t.muted }}>
            Record studio-quality, go live anywhere, and edit in minutes — the whole
            creator workflow, beautifully simple.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <button className="rounded-full px-6 py-3 text-base font-medium transition-transform hover:scale-[1.02]" style={{ background: t.accent, color: '#fff' }}>
              Start creating — free
            </button>
            <button className="rounded-full px-6 py-3 text-base font-medium transition-colors" style={{ color: t.ink }}>
              See how it works →
            </button>
          </div>
          <div className="mt-3 text-sm" style={{ color: t.muted }}>No credit card needed.</div>
          <div className="mt-9 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm" style={{ color: t.muted }}>
            {TRUST.map((x) => (
              <span key={x} className="flex items-center gap-1.5"><span style={{ color: t.accent }}>✓</span>{x}</span>
            ))}
          </div>
        </div>
        <div className="lg:pl-4">
          <StudioMock t={t} />
        </div>
      </section>

      {/* SOCIAL PROOF STRIP */}
      <section className="border-y px-6 py-10" style={{ borderColor: t.hairline }}>
        <div className="mx-auto max-w-[1120px]">
          <p className="mb-6 text-center text-sm" style={{ color: t.muted }}>Trusted by creators making</p>
          <div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-4 opacity-60">
            {LOGOS.map((l) => (
              <span key={l} className={`${display} text-lg`} style={{ color: t.ink }}>{l}</span>
            ))}
          </div>
        </div>
      </section>

      {/* FEATURE ROWS — same bg, separated by 96px rhythm */}
      {FEATURES.map((f) => (
        <section key={f.tag} className="px-6 py-24">
          <div className={`mx-auto flex max-w-[1120px] flex-col items-center gap-14 lg:flex-row ${f.flip ? 'lg:flex-row-reverse' : ''}`}>
            <div className="flex-1">
              <div className={eyebrow} style={{ color: t.accent }}>{f.tag}</div>
              <h2 className={`${display} mt-3 text-[clamp(2rem,4vw,2.6rem)] leading-[1.1]`}>{f.title}</h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed" style={{ color: t.muted }}>{f.body}</p>
            </div>
            <div className="w-full flex-1"><Mock kind={f.mock} /></div>
          </div>
        </section>
      ))}

      {/* TESTIMONIAL */}
      <section className="px-6 py-24" style={{ background: t.surfaceAlt }}>
        <div className="mx-auto max-w-[720px] text-center">
          <p className={`${display} text-[clamp(1.6rem,3.2vw,2.3rem)] leading-[1.25]`}>
            “I record, go live, and post clips without ever leaving Cue. It replaced four
            subscriptions and an entire afternoon of my week.”
          </p>
          <div className="mt-7 flex items-center justify-center gap-3">
            <span className="h-10 w-10 rounded-full" style={{ background: t.accent }} />
            <div className="text-left">
              <div className="font-medium" style={{ color: t.ink }}>Maya Okafor</div>
              <div className="text-sm" style={{ color: t.muted }}>Host, The Daily Loop</div>
            </div>
          </div>
        </div>
      </section>

      {/* COMMUNITY */}
      <section className="px-6 py-24">
        <div className="mx-auto max-w-[720px] text-center">
          <div className={eyebrow} style={{ color: t.accent }}>TOGETHER</div>
          <h2 className={`${display} mt-3 text-[clamp(2rem,4vw,2.6rem)]`}>Your people, in one place.</h2>
          <p className="mx-auto mt-5 max-w-lg text-lg" style={{ color: t.muted }}>
            Invite guests, build your audience, and keep everyone in the loop — no extra apps, no scattered links.
          </p>
          <div className="mt-9 flex justify-center -space-x-2.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <span key={i} className="h-11 w-11 rounded-full border-2" style={{ background: t.accent, borderColor: t.pageBg, opacity: 1 - i * 0.12 }} />
            ))}
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section className="px-6 py-24" style={{ background: t.surfaceAlt }}>
        <div className="mx-auto max-w-[1120px]">
          <div className="mb-14 text-center">
            <h2 className={`${display} text-[clamp(2rem,4vw,2.8rem)]`}>One subscription. The whole studio.</h2>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {TIERS.map((tier) => (
              <div key={tier.name} className="flex flex-col rounded-2xl p-7"
                style={{ background: t.surface, border: `1px solid ${tier.popular ? t.accent : t.hairline}` }}>
                <div className={eyebrow} style={{ color: t.muted }}>{tier.name}</div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className={`${display} text-5xl`} style={{ color: t.ink }}>{tier.price}</span>
                  <span className="text-sm" style={{ color: t.muted }}>/mo</span>
                </div>
                <p className="mt-2 text-sm" style={{ color: t.muted }}>{tier.blurb}</p>
                <ul className="mt-6 flex-1 space-y-2.5 text-sm">
                  {tier.features.map((feat) => (
                    <li key={feat} className="flex items-center gap-2" style={{ color: t.ink }}>
                      <span style={{ color: t.accent }}>✓</span>{feat}
                    </li>
                  ))}
                </ul>
                <button className="mt-7 rounded-full px-5 py-2.5 text-sm font-medium transition-transform hover:scale-[1.02]"
                  style={tier.popular ? { background: t.accent, color: '#fff' } : { border: `1px solid ${t.hairline}`, color: t.ink }}>
                  {tier.cta}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA BAND */}
      <section className="px-6 py-28 text-center" style={{ background: t.ink, color: t.pageBg }}>
        <h2 className={`${display} text-[clamp(2.4rem,5vw,3.6rem)]`}>Ready when you are.</h2>
        <p className="mx-auto mt-5 max-w-md text-lg" style={{ color: `${t.pageBg}B0` }}>
          Everything a creator needs — one place, one subscription.
        </p>
        <button className="mt-9 rounded-full px-8 py-3.5 text-base font-medium transition-transform hover:scale-[1.02]" style={{ background: t.accent, color: '#fff' }}>
          Start creating — free
        </button>
      </section>

      {/* FOOTER */}
      <footer className="px-6 py-12" style={{ borderTop: `1px solid ${t.hairline}` }}>
        <div className="mx-auto flex max-w-[1120px] flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex items-center gap-2">
            <span className={`grid h-6 w-6 place-items-center rounded ${display} text-xs`} style={{ background: t.ink, color: t.pageBg }}>C</span>
            <span className={`${display} text-lg`}>Cue</span>
          </div>
          <div className="flex gap-6 text-sm" style={{ color: t.muted }}>
            <span>Privacy</span><span>Terms</span><span>Careers</span><span>Contact</span>
          </div>
        </div>
      </footer>
    </main>
  );
}
