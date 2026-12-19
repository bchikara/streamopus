import mongoose from 'mongoose';
import { Workspace } from '../models/Workspace';
import { notify } from './notify';
import { MAX_UNPROVED_MS, MIN_FAILING_MS, WARN_UNPROVED_MS } from '../utils/domainRecheckRules';
import { logger } from '../utils/logger';

/**
 * Tells a workspace's owners and admins about the periodic domain re-check
 * (services/domainRecheck.ts): when a verified domain's DNS records stop
 * proving it ('failing', once per run of misses) and when Cue unverifies it
 * ('unverified'), and when no lookup has proved it for 4 days
 * ('unproved', e.g. its DNS keeps failing). Inbox line and, unless turned
 * off in Settings > Notifications, an email (kind domain_check, on by default: a lapsed SSO
 * domain stops requiring single sign-on). Never throws.
 */

type Id = mongoose.Types.ObjectId;
const DAYS = Math.round(MIN_FAILING_MS / 86_400_000);
const WARN_DAYS = Math.round(WARN_UNPROVED_MS / 86_400_000);
const MAX_DAYS = Math.round(MAX_UNPROVED_MS / 86_400_000);

export type DomainNoticeStage = 'failing' | 'unproved' | 'unverified';

function words(kind: 'custom' | 'sso', name: string, stage: DomainNoticeStage): { title: string; body: string } {
  const what = kind === 'custom' ? `the custom domain ${name}` : `the single sign-on domain ${name}`;
  const effect = kind === 'custom' ? 'your public pages stop answering on it' : 'sign-ins on it no longer go through single sign-on and it no longer requires it';
  if (stage === 'failing') {
    return {
      title: `Cue can no longer find the DNS records for ${name}`,
      body: `The records that prove ${what} are missing. If they are still missing after ${DAYS} days, ${effect}. Put them back, or verify the domain again in Settings.`,
    };
  }
  if (stage === 'unproved') {
    return {
      title: `Cue has not been able to check the DNS records for ${name}`,
      body: `For ${WARN_DAYS} days the DNS lookups for ${what} have failed. If Cue cannot confirm the records within ${MAX_DAYS} days of the last good check, ${effect}. Check the domain's DNS provider.`,
    };
  }
  return { title: `${name} is no longer verified`, body: `Cue could not confirm the records that prove ${what}, so ${effect}. Verify it again in Settings.` };
}

export async function noticeDomainCheck(workspaceId: Id, kind: 'custom' | 'sso', name: string, stage: DomainNoticeStage): Promise<void> {
  try {
    const ws = await Workspace.findById(workspaceId).select('ownerId members').lean<{ ownerId?: unknown; members?: Array<{ userId: unknown; role: string }> }>();
    if (!ws) return;
    const people = new Set([String(ws.ownerId ?? ''), ...(ws.members ?? []).filter((m) => m.role === 'owner' || m.role === 'admin').map((m) => String(m.userId))].filter(Boolean));
    const text = words(kind, name, stage);
    const link = kind === 'custom' ? '/dashboard/settings?s=white-label' : '/dashboard/settings?s=sso';
    for (const userId of people) {
      await notify(userId, 'domain_check', { ...text, link, dedupeKey: `domain_check:${kind}:${name}:${stage}:${Math.floor(Date.now() / MIN_FAILING_MS)}` });
    }
  } catch (error) {
    logger.warn('Domain check notice not sent', { domain: name, error: (error as Error).message });
  }
}
