import type { DirectoryStatus, IDirectoryEntry, IPodcastFunding, IPodcastTxt } from '../../models/Podcast';
import { DIRECTORIES, type Directory, type Verify } from './directories';
import { emailState, type EmailSettings, type EmailState } from './emailExposure';
import { readinessFor, type DirectoryReadiness, type FeedCheckLine } from './feedValidation';

/**
 * What the Distribution tab gets in one answer: the feed checklist, every
 * directory with whether it would take the feed now and where the owner says
 * it stands, the owner email's place in the feed, and the Podcasting 2.0
 * extras. Pure: the store (distributionStore.ts) gathers the inputs.
 */

export interface DirectoryView extends DirectoryReadiness {
  id: string; name: string; submitUrl?: string; via: Directory['via']; verify: Verify; steps: string[]; wait: string;
  /** One-click add through an API, only where one exists (Podcast Index). */
  api?: 'podcastindex';
  status: DirectoryStatus; url?: string; submittedAt?: string; liveAt?: string;
}

export interface DistributionView {
  feedUrl: string;
  checks: FeedCheckLine[];
  directories: DirectoryView[];
  email: EmailState & { address?: string };
  funding: IPodcastFunding[];
  txt: IPodcastTxt[];
  /** The Podcast Index key is set on the server, so the one-click add works. */
  podcastIndex: { available: boolean };
  checkedAt: string;
}

export function directoryViews(stored: readonly IDirectoryEntry[], checks: readonly FeedCheckLine[]): DirectoryView[] {
  return DIRECTORIES.map((d) => {
    const s = stored.find((e) => e.id === d.id);
    return {
      id: d.id, name: d.name, via: d.via, verify: d.verify, steps: d.steps, wait: d.wait,
      ...(d.submitUrl ? { submitUrl: d.submitUrl } : {}), ...(d.api ? { api: d.api } : {}),
      ...readinessFor(d, checks),
      status: s?.status ?? 'not-submitted',
      ...(s?.url ? { url: s.url } : {}),
      ...(s?.submittedAt ? { submittedAt: new Date(s.submittedAt).toISOString() } : {}),
      ...(s?.liveAt ? { liveAt: new Date(s.liveAt).toISOString() } : {}),
    };
  });
}

export interface ViewInput {
  feedUrl: string; checks: FeedCheckLine[]; directories: readonly IDirectoryEntry[];
  email: EmailSettings; funding: readonly IPodcastFunding[]; txt: readonly IPodcastTxt[];
  podcastIndexAvailable: boolean; now: Date;
}

export function distributionView(i: ViewInput): DistributionView {
  const address = i.email.ownerEmail?.trim();
  return {
    feedUrl: i.feedUrl,
    checks: i.checks,
    directories: directoryViews(i.directories, i.checks),
    email: { ...emailState(i.email, i.now), ...(address ? { address } : {}) },
    funding: i.funding.map((f) => ({ url: f.url, text: f.text })),
    txt: i.txt.map((t) => ({ ...(t.purpose ? { purpose: t.purpose } : {}), value: t.value })),
    podcastIndex: { available: i.podcastIndexAvailable },
    checkedAt: i.now.toISOString(),
  };
}
