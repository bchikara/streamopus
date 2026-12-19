import Image from 'next/image';
import { Check, Plus } from 'lucide-react';
import { CLIPS, EPISODE_SRC } from './episode';

/**
 * Closing visual: the week Cue planned from the demo episode, shown the way a
 * scheduler shows it (Buffer / Later week view): one column per day, a real
 * thumbnail, the platform and the time. The three clips match the ones cut in
 * the sequence above, on the same days and times, so the page ends where the
 * story did. Sunday is left open on purpose: the plan is a draft you own.
 */

/** `wide`: a 16:9 source, cropped to the 9:16 tile, so it needs a wider file than the tile (else it upscales and blurs). */
interface Post { day: string; date: number; src: string; platform: string; time: string; posted?: boolean; wide?: boolean }

const POSTS: readonly (Post | { day: string; date: number })[] = [
  { day: 'Mon', date: 16, src: '/landing/tape/cam-sam.jpg', platform: 'X', time: '11:00 am', posted: true, wide: true },
  { day: 'Tue', date: 17, src: CLIPS[0].poster, platform: CLIPS[0].platform, time: '9:00 am' },
  { day: 'Wed', date: 18, src: CLIPS[1].poster, platform: 'Shorts', time: '6:30 pm' },
  { day: 'Thu', date: 19, src: '/landing/tape/cam-maya.jpg', platform: 'LinkedIn', time: '8:00 am', wide: true },
  { day: 'Fri', date: 20, src: CLIPS[2].poster, platform: 'Reels', time: '12:15 pm' },
  { day: 'Sat', date: 21, src: EPISODE_SRC.poster, platform: 'YouTube', time: '10:00 am', wide: true },
  { day: 'Sun', date: 22 },
];

export function PostCalendar() {
  return (
    <div className="rounded-[22px] border-2 border-black bg-white p-4 shadow-[0_4px_0_0_#000] sm:p-5">
      <div className="flex items-center justify-between gap-4 px-1">
        <div>
          <p className="text-[16px] font-semibold">Next week</p>
          <p className="text-[13px] text-[#6B6F76]">6 posts from one episode</p>
        </div>
        <div className="hidden items-center gap-2.5 rounded-full border sm:flex border-[#E3E5E8] py-1 pl-1 pr-3">
          <Image src={EPISODE_SRC.poster} alt="" width={64} height={36} className="h-7 w-12 rounded-full object-cover" />
          <span className="text-[13px] font-medium">The long way round</span>
        </div>
      </div>
      <ol className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-7">
        {POSTS.map((p) => (
          <li key={p.day} className="min-w-0">
            <p className="flex items-baseline justify-between px-0.5 text-[12px]">
              <span className="text-[#6B6F76]">{p.day}</span>
              <span className="font-semibold tabular-nums">{p.date}</span>
            </p>
            {'src' in p ? <PostTile post={p} /> : (
              <div className="mt-1.5 grid aspect-[9/16] place-items-center rounded-[10px] border-[1.5px] border-dashed border-[#C9CDD2] text-[#6B6F76]">
                <Plus size={18} />
              </div>
            )}
            <p className="mt-1.5 truncate px-0.5 text-[12px] font-medium">{'src' in p ? p.platform : 'Open'}</p>
            <p className="truncate px-0.5 text-[12px] tabular-nums text-[#6B6F76]">{'src' in p ? p.time : 'No post'}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PostTile({ post }: { post: Post }) {
  return (
    <div className="relative mt-1.5 aspect-[9/16] overflow-hidden rounded-[10px] bg-black">
      <Image src={post.src} alt="" fill sizes={post.wide ? '300px' : '96px'} className="object-cover" />
      <span className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent" />
      {post.posted ? (
        <span className="absolute left-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-[#C7F000]"><Check size={12} strokeWidth={3} /></span>
      ) : (
        <span className="absolute left-1.5 top-1.5 h-2 w-2 rounded-full border border-white/80 bg-black/40" />
      )}
    </div>
  );
}
