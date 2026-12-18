import type { StyleCandidate } from '../styleExamples';

/**
 * Past posts for two of the eval's creators (run.ts): the playful gear
 * reviewer (solo) and the streamer (stream). They stand in for what
 * styleSource.ts reads in the app (published posts, approved Publisher
 * drafts), each about OTHER videos so a copied fact shows up as an invented
 * one. Each set has a rejected AI draft and an accepted unedited AI draft,
 * which the picker must leave out or rank last. The podcast and webinar
 * creators have none: their copy is written as before.
 */

const SOLO: StyleCandidate[] = [
  { platform: 'youtube', by: 'creator', at: '2026-11-20', text: 'I lived with the cheapest webcam on Amazon so you don\'t have to\nspoiler: the light matters way more than the camera. also my cat photobombs twice, sorry not sorry' },
  { platform: 'tiktok', by: 'creator', at: '2026-11-28', text: 'ok the cheap ring light is actually good?? i was SO ready to hate it' },
  { platform: 'x', by: 'creator', at: '2026-12-02', text: 'hot take: your room is the problem, not your mic. fight me' },
  { platform: 'instagram', by: 'creator', at: '2026-11-10', text: 'Kept the cheap one. Sent the fancy one back. Every. Single. Time.\nfull review is up on the channel' },
  { platform: 'x', by: 'creator', at: '2026-10-01', text: 'spent all day testing headphones and now all I can hear is the fridge' },
  { platform: 'tiktok', by: 'ai', at: '2026-12-05', rejected: true, text: 'Unlock studio-quality audio with these game-changing tips! You won\'t believe the results. #fyp #viral' },
  { platform: 'youtube', by: 'ai', at: '2026-12-06', text: 'In this video, I review three popular webcams and share my thoughts on which one offers the best value for content creators.' },
];

const STREAM: StyleCandidate[] = [
  { platform: 'x', by: 'creator', at: '2026-12-01', text: 'died to the first boss. then died to the first boss but with STYLE. we go again tonight chat' },
  { platform: 'tiktok', by: 'creator', at: '2026-11-25', text: 'chat told me not to pick the dagger. i picked the dagger. chat was right. chat is always right' },
  { platform: 'youtube', by: 'creator', at: '2026-11-18', text: 'Hollow Knight blind run - i found a bench and nearly cried\nshoutout to everyone who stayed for the whole heck of a night' },
  { platform: 'instagram', by: 'creator', at: '2026-11-30', text: 'one boss. no dignity left. HECK.' },
  { platform: 'x', by: 'creator', at: '2026-11-02', text: 'streaming later. bring snacks. bring patience. mostly patience' },
  { platform: 'x', by: 'ai', at: '2026-12-03', rejected: true, text: 'Join me on an epic gaming journey as I conquer new challenges! Don\'t miss it! #gaming #fyp' },
  { platform: 'tiktok', by: 'ai', at: '2026-12-04', text: 'Watch as the streamer faces a tough boss battle in this exciting gaming session.' },
];

const BY_TAKE: Record<string, StyleCandidate[]> = { solo: SOLO, stream: STREAM };

/** The eval writes as `eval:<take>`; the client's `examples` hook gets that person's posts (the client picks and filters). */
export const evalUserId = (take: string): string => `eval:${take}`;

export async function evalPastPosts(userId: string): Promise<StyleCandidate[]> {
  return BY_TAKE[userId.replace(/^eval:/, '')] ?? [];
}
