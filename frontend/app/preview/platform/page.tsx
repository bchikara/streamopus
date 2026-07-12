'use client';

import { PaperBackground } from '@/components/paper/PaperBackground';
import { LottieArt } from '@/components/platform/LottieArt';

/**
 * DIRECTION — "Platform" (Discord.com energy)
 * A creator PLATFORM landing: illustrated hero, playful & friendly, bold
 * alternating warm color-block feature sections, alive background. Real Lottie
 * illustrations. The AI prompt is ONE feature among many — not the whole story.
 */

const INK = '#1C1714';
const CLAY = '#B5562F';

/** alternating section colors (warm, friendly, not neon) */
const SECTIONS = [
  {
    bg: '#FBEEE2', tag: 'GO LIVE', lottie: 'video-camera', flip: false,
    title: 'Go live everywhere at once.',
    body: 'Stream to YouTube, Twitch, X and more from one place — scenes, overlays, and guests included. No OBS gymnastics.',
  },
  {
    bg: '#EAF0E6', tag: 'RECORD', lottie: 'podcast-studio', flip: true,
    title: 'Studio-quality, every guest.',
    body: 'Each person records locally in up to 4K. You get crisp, pristine source files — never cloud-compressed mush.',
  },
  {
    bg: '#FCE9E6', tag: 'EDIT', lottie: 'sound-waves', flip: false,
    title: 'Edit by editing the words.',
    body: 'Trim your video by trimming the transcript. Remove “ums” in one click. It’s editing for people who hate editing.',
  },
  {
    bg: '#EDE9F5', tag: 'CLIP & SHARE', lottie: 'share-social', flip: true,
    title: 'One recording, a week of posts.',
    body: 'AI finds your best moments and turns them into captioned reels for TikTok, Shorts and Reels — ready to publish.',
  },
];

export default function PlatformPreview() {
  return (
    <main className="relative overflow-hidden bg-[#F5EFE3]" style={{ color: INK }}>
      {/* alive warm background sits behind the hero */}
      <div className="relative">
        <PaperBackground />

        {/* nav */}
        <nav className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg font-display text-base font-extrabold text-[#F5EFE3]" style={{ background: INK }}>O</span>
            <span className="font-display text-xl font-bold tracking-tight">Cue</span>
          </div>
          <div className="hidden items-center gap-9 font-sans text-sm text-[#1C1714]/65 md:flex">
            <span className="hover:text-[#1C1714]">Product</span>
            <span className="hover:text-[#1C1714]">Creators</span>
            <span className="hover:text-[#1C1714]">Pricing</span>
            <span className="hover:text-[#1C1714]">Download</span>
          </div>
          <button className="rounded-full px-5 py-2.5 font-sans text-sm font-semibold text-[#F5EFE3] transition-transform hover:scale-[1.03]" style={{ background: INK }}>
            Open Cue
          </button>
        </nav>

        {/* HERO — illustrated, playful */}
        <section className="relative z-10 mx-auto grid max-w-6xl grid-cols-1 items-center gap-8 px-6 pb-24 pt-10 lg:grid-cols-2">
          <div className="text-center lg:text-left">
            <h1 className="font-display text-[clamp(2.8rem,6.5vw,5rem)] font-extrabold leading-[0.96] tracking-[-0.02em]">
              Your studio,
              <br /> your <span style={{ color: CLAY }}>community</span>,
              <br /> one place.
            </h1>
            <p className="mx-auto mt-6 max-w-md font-sans text-lg leading-relaxed text-[#1C1714]/70 lg:mx-0">
              Cue is where creators go live, record like a studio, edit in minutes,
              and turn it all into clips — together with their people.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3 lg:justify-start">
              <button className="rounded-full px-6 py-3 font-sans text-base font-semibold text-[#F5EFE3] transition-transform hover:scale-[1.03]" style={{ background: CLAY }}>
                Start creating — free
              </button>
              <button className="rounded-full border bg-white/60 px-6 py-3 font-sans text-base font-semibold transition-transform hover:scale-[1.03]" style={{ borderColor: '#1C171420' }}>
                ▷ Watch the demo
              </button>
            </div>
          </div>

          {/* illustrated scene — layered lottie cards */}
          <div className="relative mx-auto h-[22rem] w-full max-w-md">
            <div className="absolute left-0 top-4 w-52 rounded-3xl border border-white/70 bg-white/80 p-3 shadow-[0_30px_60px_-30px_rgba(28,23,20,0.35)] backdrop-blur-sm" style={{ transform: 'rotate(-5deg)' }}>
              <LottieArt name="podcast-studio" className="h-32 w-full" />
              <div className="px-1 pb-1 pt-2 font-sans text-xs font-semibold text-[#1C1714]/70">● Recording · studio</div>
            </div>
            <div className="absolute right-0 top-0 w-44 rounded-3xl border border-white/70 bg-white/80 p-3 shadow-[0_30px_60px_-30px_rgba(28,23,20,0.35)] backdrop-blur-sm" style={{ transform: 'rotate(4deg)' }}>
              <LottieArt name="video-camera" className="h-28 w-full" />
              <div className="px-1 pb-1 pt-2 font-sans text-xs font-semibold" style={{ color: CLAY }}>● LIVE · 1.2k watching</div>
            </div>
            <div className="absolute bottom-0 left-10 w-48 rounded-3xl border border-white/70 bg-white/80 p-3 shadow-[0_30px_60px_-30px_rgba(28,23,20,0.35)] backdrop-blur-sm" style={{ transform: 'rotate(3deg)' }}>
              <LottieArt name="share-social" className="h-28 w-full" />
              <div className="px-1 pb-1 pt-2 font-sans text-xs font-semibold text-[#1C1714]/70">3 clips ready ✦</div>
            </div>
          </div>
        </section>
      </div>

      {/* ALTERNATING COLOR-BLOCK FEATURE SECTIONS */}
      {SECTIONS.map((s) => (
        <section key={s.tag} style={{ background: s.bg }} className="px-6 py-20">
          <div className={`mx-auto flex max-w-5xl flex-col items-center gap-10 lg:flex-row ${s.flip ? 'lg:flex-row-reverse' : ''}`}>
            <div className="flex-1">
              <div className="mb-3 font-sans text-xs font-bold uppercase tracking-[0.2em]" style={{ color: CLAY }}>{s.tag}</div>
              <h2 className="font-display text-3xl font-extrabold leading-tight sm:text-4xl">{s.title}</h2>
              <p className="mt-4 max-w-md font-sans text-lg leading-relaxed text-[#1C1714]/70">{s.body}</p>
            </div>
            <div className="flex flex-1 justify-center">
              <div className="w-72 rounded-3xl border border-white/70 bg-white/70 p-5 shadow-[0_30px_70px_-40px_rgba(28,23,20,0.4)] backdrop-blur-sm">
                <LottieArt name={s.lottie} className="h-48 w-full" />
              </div>
            </div>
          </div>
        </section>
      ))}

      {/* AI = ONE FEATURE (not the hero) */}
      <section className="px-6 py-20" style={{ background: '#1C1714', color: '#F5EFE3' }}>
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-3 font-sans text-xs font-bold uppercase tracking-[0.2em]" style={{ color: '#E8A37C' }}>and when you want a shortcut</div>
          <h2 className="font-display text-3xl font-extrabold sm:text-4xl">Just tell Cue what to make.</h2>
          <p className="mx-auto mt-4 max-w-lg font-sans text-lg text-[#F5EFE3]/70">
            Type or speak — “go live with a guest”, “turn this into reels” — and Cue sets it all up for you. One of many ways in.
          </p>
          <div className="mx-auto mt-8 flex max-w-lg items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.06] p-2 pl-5">
            <span style={{ color: '#E8A37C' }}>✦</span>
            <input placeholder="What do you want to make?" className="flex-1 bg-transparent font-sans text-base outline-none placeholder:text-[#F5EFE3]/40" />
            <button className="rounded-xl px-5 py-2.5 font-sans text-sm font-semibold text-[#1C1714]" style={{ background: '#E8A37C' }}>Create →</button>
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="px-6 py-24 text-center" style={{ background: '#F5EFE3' }}>
        <LottieArt name="rocket-launch" className="mx-auto mb-4 h-28 w-28" />
        <h2 className="font-display text-4xl font-extrabold sm:text-5xl">Ready when you are.</h2>
        <p className="mx-auto mt-4 max-w-md font-sans text-lg text-[#1C1714]/70">Everything a creator needs — in one place, one subscription.</p>
        <button className="mt-8 rounded-full px-8 py-3.5 font-sans text-base font-semibold text-[#F5EFE3] transition-transform hover:scale-[1.03]" style={{ background: CLAY }}>
          Start creating — free
        </button>
      </section>

      <footer className="border-t px-6 py-10" style={{ borderColor: '#1C171418' }}>
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded font-display text-xs font-extrabold text-[#F5EFE3]" style={{ background: INK }}>O</span>
            <span className="font-display font-bold">Cue</span>
          </div>
          <div className="flex gap-6 font-sans text-sm text-[#1C1714]/60">
            <span>Privacy</span><span>Terms</span><span>Careers</span><span>Contact</span>
          </div>
        </div>
      </footer>
    </main>
  );
}
