'use client';

/**
 * HeroBackdrop — the calm, premium dark hero background (research-spec).
 * Near-black canvas + ONE faint cool aura with a whisper of lime behind the
 * focal area + film grain to kill banding + corner vignette. Lime stays OUT of
 * the background as a fill (≤6% opacity glow only). Mostly static with an
 * ultra-slow breathe; CSS-only, no WebGL, reduced-motion safe.
 */
export function HeroBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* base canvas: warm-near-black, a hair cooler at top */}
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(180deg, #080A09 0%, #0A0807 55%, #0A0807 100%)' }}
      />
      {/* the ONE glow — faint lime light behind the focal area, slow breathe */}
      <div
        className="absolute inset-0 motion-safe:animate-[heroBreathe_22s_ease-in-out_infinite]"
        style={{
          background:
            'radial-gradient(58% 44% at 50% 36%, rgba(199,240,0,0.05) 0%, rgba(120,150,40,0.028) 36%, rgba(10,8,7,0) 70%)',
        }}
      />
      {/* cool depth wash from the top, keeps it from feeling muddy */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(50% 40% at 50% 0%, rgba(42,52,57,0.06), transparent 60%)' }}
      />
      {/* film grain — the cheap "expensive" trick, kills banding on dark */}
      <div
        className="absolute inset-0 opacity-[0.022] mix-blend-overlay"
        style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")" }}
      />
      {/* corner vignette to focus center + let lime CTAs pop */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(120% 120% at 50% 45%, transparent 55%, rgba(0,0,0,0.28) 100%)' }}
      />
    </div>
  );
}
