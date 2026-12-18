import mongoose from 'mongoose';
import { CustomDomain } from '../models/CustomDomain';
import { SsoDomain } from '../models/Sso';
import { resolveCname, resolveTxt } from './sso/dns';
import { customDomainsOn, forgetHost } from './customDomains/resolve';
import { forgetSsoRequirements } from './sso/policy';
import { auditInWorkspace } from './audit/auditLog';
import { noticeDomainCheck } from './domainRecheckNotice';
import { env } from '../config/env';
import { cnamePoints } from '../utils/customDomainRules';
import { TXT_NAME, txtProves } from '../utils/ssoRules';
import { RECHECK_BATCH, RECHECK_CONCURRENCY, recheckDueBefore, recheckStep, type CheckResult, type RecheckStep } from '../utils/domainRecheckRules';
import { logger } from '../utils/logger';

/**
 * The periodic DNS re-check of verified domains (utils/domainRecheckRules.ts),
 * run by queues/domainRecheckQueue.ts. Lookups are strict (services/sso/dns.ts:
 * only an authoritative "no records" is a miss) and run RECHECK_CONCURRENCY at
 * a time. Every attempt writes `lastAttemptAt`, which orders the queue, so a
 * domain whose resolver keeps failing never starves the rest. A domain
 * unverified (MAX_FAILED_CHECKS misses over MIN_FAILING_MS): a custom domain
 * stops serving at once (its cached host answer is deleted), an SSO domain
 * stops routing sign-ins and stops requiring SSO. Owners and admins are told
 * when misses start and when it is unverified (domainRecheckNotice.ts). Each
 * write is conditional on the row still being verified, so a manual verify or
 * removal meanwhile wins. One audit line per unverify.
 */

type Id = mongoose.Types.ObjectId;
const SYSTEM = 'Cue (domain re-check)';

interface Row { _id: Id; workspaceId: Id; token: string; failedChecks?: number; firstFailedAt?: Date | null; lastProvedAt?: Date | null; lastAttemptAt?: Date | null }
interface Target { row: Row; name: string; kind: 'custom' | 'sso'; check: () => Promise<{ ok: boolean; extra?: Record<string, unknown> }> }

async function lookup(t: Target): Promise<{ result: CheckResult; extra: Record<string, unknown> }> {
  try {
    const r = await t.check();
    return { result: r.ok ? 'proved' : 'missing', extra: r.extra ?? {} };
  } catch {
    return { result: 'error', extra: {} };
  }
}

function setOf(step: RecheckStep, now: Date, extra: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = { lastAttemptAt: now, lastProvedAt: step.lastProvedAt, failedChecks: step.failedChecks, firstFailedAt: step.firstFailedAt };
  if (!step.counted) return { lastAttemptAt: now, lastProvedAt: step.lastProvedAt };
  return { ...base, checkedAt: now, ...extra, ...(step.unverify ? { verifiedAt: null } : {}) };
}

/** One domain: look, write the outcome; true when it was unverified now. */
async function recheckOne(t: Target, now: Date): Promise<boolean> {
  const { result, extra } = await lookup(t);
  const step = recheckStep(t.row, result, now);
  const model = (t.kind === 'custom' ? CustomDomain : SsoDomain) as unknown as mongoose.Model<Row>;
  const done = await model.updateOne({ _id: t.row._id, verifiedAt: { $type: 'date' } }, { $set: setOf(step, now, extra) });
  if (done.modifiedCount !== 1) return false;
  if (step.warn) await noticeDomainCheck(t.row.workspaceId, t.kind, t.name, step.warn);
  if (!step.unverify) return false;
  if (t.kind === 'custom') await forgetHost(t.name); else forgetSsoRequirements();
  logger.warn('Domain no longer verified', { kind: t.kind, domain: t.name, workspaceId: String(t.row.workspaceId) });
  auditInWorkspace(null, t.row.workspaceId, t.kind === 'custom' ? 'domain.unverified' : 'sso.domain_unverified', { kind: 'domain', id: t.name, name: t.name },
    `${SYSTEM}: the DNS records no longer prove it; verify it again in Settings`);
  await noticeDomainCheck(t.row.workspaceId, t.kind, t.name, 'unverified');
  return true;
}

/** Runs the targets RECHECK_CONCURRENCY at a time; counts the ones unverified. */
async function runAll(targets: Target[], now: Date): Promise<number> {
  let dropped = 0;
  for (let i = 0; i < targets.length; i += RECHECK_CONCURRENCY) {
    const done = await Promise.all(targets.slice(i, i + RECHECK_CONCURRENCY).map((t) => recheckOne(t, now).catch((e: Error) => {
      logger.warn('Domain re-check failed', { domain: t.name, error: e.message });
      return false;
    })));
    dropped += done.filter(Boolean).length;
  }
  return dropped;
}

const due = (now: Date) => ({ verifiedAt: { $type: 'date' }, $or: [{ lastAttemptAt: null }, { lastAttemptAt: { $lte: recheckDueBefore(now.getTime()) } }] });

async function customTargets(now: Date): Promise<Target[]> {
  if (!customDomainsOn()) return [];
  const rows = await CustomDomain.find(due(now)).sort({ lastAttemptAt: 1, _id: 1 }).limit(RECHECK_BATCH)
    .select('workspaceId host token failedChecks firstFailedAt lastProvedAt lastAttemptAt').lean<Array<Row & { host: string }>>();
  return rows.map((d) => ({
    row: d, name: d.host, kind: 'custom' as const,
    check: async () => {
      const [txt, cname] = await Promise.all([resolveTxt(TXT_NAME(d.host), { strict: true }), resolveCname(d.host, { strict: true })]);
      const found = { txt: txtProves(txt, d.token), cname: cnamePoints(cname, env.CUSTOM_DOMAIN_TARGET) };
      return { ok: found.txt && found.cname, extra: { lastCheck: found } };
    },
  }));
}

async function ssoTargets(now: Date): Promise<Target[]> {
  const rows = await SsoDomain.find(due(now)).sort({ lastAttemptAt: 1, _id: 1 }).limit(RECHECK_BATCH)
    .select('workspaceId domain token failedChecks firstFailedAt lastProvedAt lastAttemptAt').lean<Array<Row & { domain: string }>>();
  return rows.map((d) => ({
    row: d, name: d.domain, kind: 'sso' as const,
    check: async () => ({ ok: txtProves(await resolveTxt(TXT_NAME(d.domain), { strict: true }), d.token) }),
  }));
}

/** One pass over the due custom and SSO domains. */
export async function recheckDomains(now = new Date()): Promise<{ custom: number; sso: number }> {
  const custom = await runAll(await customTargets(now), now);
  const sso = await runAll(await ssoTargets(now), now);
  if (custom || sso) logger.info('Domain re-check pass', { unverifiedCustom: custom, unverifiedSso: sso });
  return { custom, sso };
}
