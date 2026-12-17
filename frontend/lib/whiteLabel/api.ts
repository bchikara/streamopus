import { api } from '@/lib/api';
import type { Result, SudoReason } from '@/lib/developer/api';

/**
 * Settings > White label and domain (backend controllers/brandingController.ts).
 * Answers reuse Settings > Developer's Result shape so the same in-place
 * "confirm it's you" prompt (sudo) works for the domain steps.
 */

export interface WhiteLabelSettings { on: boolean; brandId: string | null; favicon: string; senderName: string }
export interface DnsRecord { type: 'CNAME' | 'TXT'; name: string; value: string }
export interface CustomDomain {
  id: string; host: string; verified: boolean; verifiedAt: string | null; checkedAt: string | null;
  lastCheck: { txt: boolean; cname: boolean } | null; records: DnsRecord[];
}
export interface Branding {
  onPlan: boolean; planNote: string | null; whiteLabel: WhiteLabelSettings;
  /** Custom domains are set up on this server (CUSTOM_DOMAIN_TARGET). */
  domainsOn: boolean; target: string | null; domains: CustomDomain[];
}

type Reply = { success?: boolean; message?: string; code?: string; status?: number; reauth?: unknown } & Record<string, unknown>;
const REASONS: readonly string[] = ['password-needed', 'password', 'recent-sign-in'];

function wrap(r: Reply, fallback: string): Result<Branding> {
  const v = r.success && r.branding && typeof r.branding === 'object' ? (r.branding as Branding) : undefined;
  if (v) return { ok: true, value: v };
  const reauth = r.status === 403 && typeof r.reauth === 'string' && REASONS.includes(r.reauth) ? (r.reauth as SudoReason) : undefined;
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code, ...(reauth ? { reauth } : {}) };
}

const base = (ws: string) => `/api/workspaces/${encodeURIComponent(ws)}/branding`;
const withPassword = <B extends object>(body: B, password?: string): B & { password?: string } => (password ? { ...body, password } : body);

export const getBranding = async (ws: string): Promise<Result<Branding>> =>
  wrap((await api.get(base(ws))) as unknown as Reply, 'Could not load white label and domain.');

export const saveWhiteLabel = async (ws: string, patch: Partial<WhiteLabelSettings>): Promise<Result<Branding>> =>
  wrap((await api.put(`${base(ws)}/white-label`, patch)) as unknown as Reply, 'That was not saved. Try again.');

export const addDomain = async (ws: string, host: string, password?: string): Promise<Result<Branding>> =>
  wrap((await api.post(`${base(ws)}/domains`, withPassword({ host }, password))) as unknown as Reply, 'The domain was not added. Try again.');

export const verifyDomain = async (ws: string, id: string, password?: string): Promise<Result<Branding>> =>
  wrap((await api.post(`${base(ws)}/domains/${encodeURIComponent(id)}/verify`, withPassword({}, password))) as unknown as Reply, 'The domain could not be checked. Try again.');

export const removeDomain = async (ws: string, id: string, password?: string): Promise<Result<Branding>> =>
  wrap((await api.delete(`${base(ws)}/domains/${encodeURIComponent(id)}`, withPassword({}, password))) as unknown as Reply, 'The domain was not removed. Try again.');
