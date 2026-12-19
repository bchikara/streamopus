'use client';

import Image from 'next/image';
import { motion, useReducedMotion } from 'framer-motion';
import { INK, LIME } from './art-kit';
import { BrandTile, type Brand } from './brands';
import { GAME } from './game';
import { InViewVideo } from './InViewVideo';

/**
 * Multistream, shown the way Restream and StreamYard list destinations: one
 * studio on the left streaming real gameplay, and the same show arriving on
 * every platform as a destination card (official logo, live viewers, the
 * same frame). Lines carry the stream continuously. Geometry is a 1200x580
 * drawing with HTML laid over it in percentages; text scales with cqw.
 */

const W = 1200;
const H = 580;
const at = (x: number, y: number, w: number) => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%` });
const TEXT = 'text-[clamp(8px,1.25cqw,15px)]';

const HUB = { x: 572, y: 290 };
const CARD_W = 330;
const CARD_H = 92;
const DESTS: { brand: Brand; name: string; viewers: string; x: number; cy: number; vertical?: boolean }[] = [
  { brand: 'youtube', name: 'YouTube', viewers: '1,204', x: 760, cy: 62 },
  { brand: 'tiktok', name: 'TikTok', viewers: '880', x: 820, cy: 176, vertical: true },
  { brand: 'twitch', name: 'Twitch', viewers: '342', x: 850, cy: 290 },
  { brand: 'linkedin', name: 'LinkedIn', viewers: '215', x: 820, cy: 404 },
  { brand: 'facebook', name: 'Facebook', viewers: '96', x: 760, cy: 518 },
];

export function BroadcastScene() {
  return (
    <>
      <div className="hidden md:block"><Scene /></div>
      <StackedScene />
    </>
  );
}

function Scene() {
  return (
    <div className="relative w-full [container-type:inline-size]" style={{ aspectRatio: `${W} / ${H}` }} role="img" aria-label="One Cue studio streaming live to YouTube, TikTok, Twitch, LinkedIn and Facebook at the same time (an illustration; viewer numbers are examples)">
      <Lines />
      <StudioCard />
      <div className="absolute grid place-items-center rounded-full border-2 border-black" style={{ ...at(HUB.x - 36, HUB.y - 36, 72), aspectRatio: '1', background: LIME }}>
        <svg viewBox="0 0 24 24" className="h-[50%] w-[50%]" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="2" fill={INK} />
          <path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" />
        </svg>
      </div>
      {DESTS.map((d) => <DestinationCard key={d.brand} {...d} />)}
    </div>
  );
}

function Lines() {
  const reduce = useReducedMotion();
  const paths = [
    `M470 ${HUB.y} H${HUB.x - 40}`,
    ...DESTS.map((d) => `M${HUB.x + 40} ${HUB.y} C ${HUB.x + 110} ${HUB.y}, ${d.x - 90} ${d.cy}, ${d.x - 8} ${d.cy}`),
  ];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden>
      {paths.map((d) => (
        <motion.path
          key={d}
          d={d}
          fill="none"
          stroke={INK}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="5 9"
          animate={reduce ? undefined : { strokeDashoffset: [0, -28] }}
          transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
        />
      ))}
    </svg>
  );
}

function StudioCard() {
  return (
    <div className={`absolute overflow-hidden rounded-[1.6cqw] border-2 border-black bg-white shadow-[0_4px_0_0_#000] ${TEXT}`} style={at(16, 112, 454)}>
      <div className="flex items-center justify-between px-[1.2cqw] py-[0.9cqw]">
        <span className="flex items-center gap-[0.5em] font-semibold">
          <span className="h-[0.6em] w-[0.6em] rounded-full bg-[#FF3B1F]" /> Your studio
        </span>
        <span className="flex items-center gap-[0.5em] rounded-full bg-[#FF3B1F] px-[0.8em] py-[0.2em] font-semibold text-black">LIVE 12:41</span>
      </div>
      <InViewVideo className="block aspect-video w-full object-cover" poster={GAME.poster}>
        <source src={GAME.webm} type="video/webm" />
        <source src={GAME.mp4} type="video/mp4" />
      </InViewVideo>
      <p className="px-[1.2cqw] py-[0.9cqw] text-[#4A4E55]">Streaming to 5 destinations</p>
    </div>
  );
}

function DestinationCard({ brand, name, viewers, x, cy, vertical }: (typeof DESTS)[number]) {
  return (
    <div
      className={`absolute flex items-center gap-[1cqw] rounded-[1.2cqw] border-2 border-black bg-white p-[0.7cqw] shadow-[0_4px_0_0_#000] ${TEXT}`}
      style={{ ...at(x, cy - CARD_H / 2, CARD_W), height: `${(CARD_H / H) * 100}%` }}
    >
      <span className={`relative h-full shrink-0 overflow-hidden rounded-[0.6cqw] bg-black ${vertical ? 'aspect-[9/16]' : 'aspect-video'}`}>
        <Image src={vertical ? GAME.vertical : GAME.poster} alt="" fill sizes="140px" className="object-cover" />
        <span className="absolute left-[6%] top-[8%] h-[0.5cqw] w-[0.5cqw] rounded-full bg-[#FF3B1F]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-[0.6cqw] font-semibold">
          <BrandTile name={brand} className="h-[2.1cqw] w-[2.1cqw]" />
          {name}
        </span>
        <span className="mt-[0.4cqw] flex items-center gap-[0.4em] tabular-nums text-[#4A4E55]">
          <span className="h-[0.5em] w-[0.5em] rounded-full bg-[#FF3B1F]" /> {viewers} watching
        </span>
      </span>
    </div>
  );
}

/** Phones: the same story as a stack, studio on top and destinations as a list. */
function StackedScene() {
  return (
    <div className="md:hidden" role="img" aria-label="One Cue studio streaming live to YouTube, TikTok, Twitch, LinkedIn and Facebook at the same time (an illustration; viewer numbers are examples)">
      <div className="overflow-hidden rounded-2xl border-2 border-black bg-white text-[14px] shadow-[0_4px_0_0_#000]">
        <div className="flex items-center justify-between px-3 py-2.5">
          <span className="flex items-center gap-2 font-semibold"><span className="h-2 w-2 rounded-full bg-[#FF3B1F]" /> Your studio</span>
          <span className="rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[13px] font-semibold text-black">LIVE 12:41</span>
        </div>
        <Image src={GAME.poster} alt="" width={1280} height={720} className="block aspect-video w-full object-cover" />
      </div>
      <div className="flex justify-center py-2" aria-hidden>
        <svg viewBox="0 0 20 44" className="h-11 w-5">
          <path d="M10 0 V44" stroke={INK} strokeWidth={2} strokeDasharray="4 6" strokeLinecap="round" />
        </svg>
      </div>
      <ul className="grid gap-2">
        {DESTS.map((d) => (
          <li key={d.brand} className="flex items-center gap-3 rounded-xl border-2 border-black bg-white p-2 text-[14px]">
            <BrandTile name={d.brand} className="h-8 w-8" />
            <span className="flex-1 font-semibold">{d.name}</span>
            <span className="flex items-center gap-1.5 tabular-nums text-[#4A4E55]"><span className="h-2 w-2 rounded-full bg-[#FF3B1F]" />{d.viewers} watching</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
