import { call } from './api';
import type { Distribution, DirectoryStatus, EmailMode, Funding, Txt } from './distributionState';

/** The Distribution tab over REST (backend controllers/podcastDistributionController.ts). */

const base = (id: string) => `/api/podcasts/${encodeURIComponent(id)}/distribution`;
type One = { distribution: Distribution };

export const distributionApi = {
  get: (id: string) => call<One>('GET', base(id)),
  email: (id: string, mode: EmailMode, days?: number) => call<One>('PUT', `${base(id)}/email`, { mode, ...(days ? { days } : {}) }),
  extras: (id: string, body: { funding?: Funding[]; txt?: Txt[] }) => call<One>('PUT', `${base(id)}/extras`, body),
  directory: (id: string, dir: string, status: DirectoryStatus, url?: string) => call<One>('PUT', `${base(id)}/directories/${encodeURIComponent(dir)}`, { status, ...(url ? { url } : {}) }),
  podcastIndex: (id: string) => call<One>('POST', `${base(id)}/podcastindex`),
};
