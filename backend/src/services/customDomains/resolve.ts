import mongoose from 'mongoose';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { CustomDomain } from '../../models/CustomDomain';
import { Workspace } from '../../models/Workspace';
import { isOwnHost, ownHostsFrom, type OwnHosts } from '../../utils/customDomainRules';
import { studioStore } from '../studioStore';
import { workspaceOnPlan, workspaceIdOfHome } from '../whiteLabel/whiteLabel';

/**
 * Host -> workspace for custom domains (adv-cdn-custom). Only a verified row
 * of a workspace still on a plan that includes it answers. The answer (or
 * "none") is kept 60 s in the shared studio store (Redis), so every instance
 * reads the same entry and a removal or verification, which deletes it, takes
 * effect at once everywhere. Links in emails and pages are built only from
 * these rows (publicBaseOf), never from a request's Host header.
 */

type Id = mongoose.Types.ObjectId;
const TTL_S = 60;
const key = (host: string): string => `cd:host:${host}`;

export interface HostMatch { workspaceId: string; host: string }

let own: OwnHosts | null = null;
export function ownHosts(): OwnHosts {
  own ??= ownHostsFrom({
    frontendUrls: env.FRONTEND_URL, publicApiUrl: env.PUBLIC_API_URL, packOrigin: env.PACK_CONTENT_ORIGIN,
    cookieDomain: env.COOKIE_DOMAIN, target: env.CUSTOM_DOMAIN_TARGET, extra: env.APP_HOSTS,
  });
  return own;
}

/** Custom domains are set up on this server (CUSTOM_DOMAIN_TARGET). */
export const customDomainsOn = (): boolean => Boolean(env.CUSTOM_DOMAIN_TARGET);

/** A host that is not Cue's own, once custom domains are on; '' otherwise. */
export function customHostOf(host: string): string {
  return customDomainsOn() && host && !isOwnHost(host, ownHosts()) ? host : '';
}

async function lookup(host: string): Promise<HostMatch | null> {
  const row = await CustomDomain.findOne({ host, verifiedAt: { $type: 'date' } }).select('workspaceId host').lean<{ workspaceId: Id; host: string } | null>();
  if (!row) return null;
  const ws = await Workspace.findById(row.workspaceId).select('ownerId').lean<{ ownerId: Id } | null>();
  if (!ws || !(await workspaceOnPlan(ws))) return null;
  return { workspaceId: String(row.workspaceId), host: row.host };
}

/** The workspace a verified custom host belongs to, or null (unknown, pending, removed, or off the plan). */
export async function resolveHost(host: string): Promise<HostMatch | null> {
  if (!customDomainsOn() || !host) return null;
  const store = studioStore();
  try {
    const hit = await store.get(key(host));
    if (hit === 'none') return null;
    if (hit) {
      const v = JSON.parse(hit) as HostMatch;
      if (v.host === host && mongoose.Types.ObjectId.isValid(v.workspaceId)) return v;
    }
  } catch (e) {
    logger.warn('Custom domain cache unreadable', { error: (e as Error).message });
  }
  const match = await lookup(host);
  await store.set(key(host), match ? JSON.stringify(match) : 'none', TTL_S).catch(() => undefined);
  return match;
}

/** Drops the cached answer for a host (called on verify and remove, before answering). */
export async function forgetHost(host: string): Promise<void> {
  await studioStore().del(key(host));
}

/** The verified host a workspace's links use, or null. */
export async function activeHostOf(workspaceId: unknown): Promise<string | null> {
  if (!customDomainsOn() || !workspaceId || !mongoose.Types.ObjectId.isValid(String(workspaceId))) return null;
  const row = await CustomDomain.findOne({ workspaceId: new mongoose.Types.ObjectId(String(workspaceId)), verifiedAt: { $type: 'date' } })
    .select('host').lean<{ host: string } | null>();
  if (!row) return null;
  const ws = await Workspace.findById(String(workspaceId)).select('ownerId').lean<{ ownerId: Id } | null>();
  return ws && (await workspaceOnPlan(ws)) ? row.host : null;
}

export const appBase = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/+$/, '');

/** Where a document's public links point: https://<its workspace's verified domain>, else the app. */
export async function publicBaseOf(home: { userId?: unknown; workspaceId?: unknown }): Promise<string> {
  const host = await activeHostOf(await workspaceIdOfHome(home));
  return host ? `https://${host}` : appBase();
}

/** Whether a document may be shown on the custom host a request came in on (none = Cue's own host: always). */
export async function hostServes(match: HostMatch | null | undefined, home: { userId?: unknown; workspaceId?: unknown }): Promise<boolean> {
  if (!match) return true;
  return (await workspaceIdOfHome(home)) === match.workspaceId;
}
