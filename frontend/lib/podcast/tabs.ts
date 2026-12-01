/** The podcast page's tabs (components/tape/podcasts/PodcastPage.tsx); `?tab=` picks one. Plain module so the server page can read it. */
export const PODCAST_TABS = [{ id: 'episodes', label: 'Episodes' }, { id: 'distribution', label: 'Distribution' }, { id: 'details', label: 'Details' }] as const;
export type PodcastTab = (typeof PODCAST_TABS)[number]['id'];
export const podcastTabOf = (v: string | undefined): PodcastTab => PODCAST_TABS.find((t) => t.id === v)?.id ?? 'episodes';
