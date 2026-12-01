import { GROUP_ORDER, type ConnectGuide, type GuideGroup } from './connectGuideTypes';
import { STREAM_GUIDES } from './guidesStream';
import { ACCOUNT_GUIDES } from './guidesAccounts';

export * from './connectGuideTypes';

/** Every How to connect guide, in reading order. Edit the text in guidesStream.ts and guidesAccounts.ts. */
export const CONNECT_GUIDES: ConnectGuide[] = [...STREAM_GUIDES, ...ACCOUNT_GUIDES];

const BY_ID = new Map(CONNECT_GUIDES.map((g) => [g.id, g]));

export const guideById = (id: string): ConnectGuide | undefined => BY_ID.get(id);

export function guidesByGroup(): Array<{ group: GuideGroup; guides: ConnectGuide[] }> {
  return GROUP_ORDER.map((group) => ({ group, guides: CONNECT_GUIDES.filter((g) => g.group === group) })).filter((s) => s.guides.length > 0);
}
