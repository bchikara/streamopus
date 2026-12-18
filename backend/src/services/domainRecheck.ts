import mongoose from 'mongoose';
import { CustomDomain } from '../models/CustomDomain';
import { SsoDomain } from '../models/Sso';
import { resolveCname, resolveTxt } from './sso/dns';
import { customDomainsOn, forgetHost } from './customDomains/resolve';
import { forgetSsoRequirements } from './sso/policy';
import { auditInWorkspace } from './audit/auditLog';
import { env } from '../config/env';
import { cnamePoints } from '../utils/customDomainRules';
import { TXT_NAME, txtProves } from '../utils/ssoRules';
import { RECHECK_BATCH, recheckDueBefore, recheckStep, type CheckResult } from '../utils/domainRecheckRules';
import { logger } from '../utils/logger';

/**
 * The periodic DNS re-check of verified domains (utils/domainRecheckRules.ts),
 * run by queues/domainRecheckQueue.ts. A domain that stops proving itself for
 * MAX_FAILED_CHECKS checks in a row goes back to unverified: a custom domain
 * stops serving at once (its cached host answer is deleted), an SSO domain
 * stops routing sign-ins and stops requiring SSO until it is verified again.
 * Each write is conditional on the row still being verified, so a manual
 * verify or removal meanwhile wins. Writes one audit line per unverify.
 */

type Id = mongoose.Types.ObjectId;
const SYSTEM = 'Cue (domain re-check)';

async function lookup(fn: () => Promise<boolean>): Promise<CheckResult> {
  try { return (await fn()) ? 'proved' : 'missing'; } catch { return 'error'; }
}

interface Row { _id: Id; workspaceId: Id; token: string; failedChecks?: number }

/** Applies one check's result to a still-verified row; true when it was unverified. */
async function apply(model: typeof CustomDomain | typeof SsoDomain, row: Row, result: CheckResult, now: Date, extra: Record<string, unknown> = {}): Promise<boolean> {
  const step = recheckStep(row.failedChecks ?? 0, result);
  if (!step.touched) return false;
  const set = step.unverify ? { verifiedAt: null, failedChecks: 0, checkedAt: now, ...extra } : { failedChecks: step.failedChecks, checkedAt: now, ...extra };
  const m = model as unknown as mongoose.Model<Row>;
  const done = await m.updateOne({ _id: row._id, verifiedAt: { $type: 'date' } }, { $set: set });
  return step.unverify && done.modifiedCount === 1;
}

async function recheckCustom(now: Date): Promise<number> {
  if (!customDomainsOn()) return 0;
  const rows = await CustomDomain.find({ verifiedAt: { $type: 'date' }, $or: [{ checkedAt: null }, { checkedAt: { $lte: recheckDueBefore(now.getTime()) } }] })
    .sort({ checkedAt: 1 }).limit(RECHECK_BATCH).select('workspaceId host token failedChecks').lean<Array<Row & { host: string }>>();
  let dropped = 0;
  for (const d of rows) {
    let found = { txt: false, cname: false };
    const result = await lookup(async () => {
      const [txt, cname] = await Promise.all([resolveTxt(TXT_NAME(d.host)), resolveCname(d.host)]);
      found = { txt: txtProves(txt, d.token), cname: cnamePoints(cname, env.CUSTOM_DOMAIN_TARGET) };
      return found.txt && found.cname;
    });
    if (!(await apply(CustomDomain, d, result, now, result === 'error' ? {} : { lastCheck: found }))) continue;
    dropped++;
    await forgetHost(d.host);
    logger.warn('Custom domain no longer verified', { host: d.host, workspaceId: String(d.workspaceId) });
    auditInWorkspace(null, d.workspaceId, 'domain.unverified', { kind: 'domain', id: d.host, name: d.host }, `${SYSTEM}: the DNS records no longer prove it; verify it again in Settings`);
  }
  return dropped;
}

async function recheckSso(now: Date): Promise<number> {
  const rows = await SsoDomain.find({ verifiedAt: { $type: 'date' }, $or: [{ checkedAt: null }, { checkedAt: { $lte: recheckDueBefore(now.getTime()) } }] })
    .sort({ checkedAt: 1 }).limit(RECHECK_BATCH).select('workspaceId domain token failedChecks').lean<Array<Row & { domain: string }>>();
  let dropped = 0;
  for (const d of rows) {
    const result = await lookup(async () => txtProves(await resolveTxt(TXT_NAME(d.domain)), d.token));
    if (!(await apply(SsoDomain, d, result, now))) continue;
    dropped++;
    forgetSsoRequirements();
    logger.warn('SSO domain no longer verified', { domain: d.domain, workspaceId: String(d.workspaceId) });
    auditInWorkspace(null, d.workspaceId, 'sso.domain_unverified', { kind: 'domain', id: d.domain, name: d.domain }, `${SYSTEM}: the TXT record no longer proves it; verify it again in Settings`);
  }
  return dropped;
}

/** One pass over the due custom and SSO domains. */
export async function recheckDomains(now = new Date()): Promise<{ custom: number; sso: number }> {
  const custom = await recheckCustom(now);
  const sso = await recheckSso(now);
  if (custom || sso) logger.info('Domain re-check pass', { unverifiedCustom: custom, unverifiedSso: sso });
  return { custom, sso };
}
